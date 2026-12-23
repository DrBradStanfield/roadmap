import path from 'path';
import { getArg } from '../packages/health-core/src/models';


export const servedFallback = (m: { is_fallback: boolean | null; failure_mode: string | null }) => m.is_fallback === true || m.failure_mode === 'refusal';
// On YouTube the bot posts nothing on a failed turn.
const fallbackLabel = (m: { platform: string; failure_mode: string | null }) =>
  `${m.failure_mode === 'refusal' ? 'REFUSAL' : 'FALLBACK'}${m.platform === 'youtube' ? ' · not posted' : ''}`;
export const assistantBadge = (m: { platform: string; is_fallback: boolean | null; failure_mode: string | null }, route?: RoutingEvent): string | null =>
  servedFallback(m) ? fallbackLabel(m)
    : route?.router_context?.posted === false ? `NOT POSTED · ${route.router_context.skipReason ?? 'no reason'}` : null;

const args = process.argv.slice(2);

export const days = parseInt(getArg(args, '--days', '5'), 10);
export const fromExisting: string | null = args.includes('--from-existing') ? getArg(args, '--from-existing', '') : null;
export const outputDir = getArg(args, '--output-dir', fromExisting ?? path.join(process.cwd(), 'tmp', `chat-audit-${new Date().toISOString().slice(0, 10)}`));
export const skipHtml = args.includes('--no-html');


const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

if (!fromExisting && (!SUPABASE_URL || !SUPABASE_SERVICE_KEY)) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_KEY must be set (unless using --from-existing)');
  console.error('Tip: source the .env file: source .env && npx tsx tools/chat-audit-pull.ts');
  process.exit(1);
}


export interface Message {
  message_id: string;
  created_at: string;
  platform: string;
  external_id: string | null;
  conversation_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  discord_message_id: string | null;
  // True when the LLM call failed and we substituted the fallback message.
  is_fallback: boolean;
  // An empty response is whitespace-only. A refusal leaves is_fallback false.
  // Null on success and on older rows without a recorded cause.
  failure_mode: string | null;
  // Raw error string truncated to 500 characters for api-error fallbacks. Null otherwise.
  error_detail: string | null;
}

export interface RoutingEvent {
  created_at: string;
  // Null on widget turns, unanswered YouTube turns and silent Discord SPAM turns.
  message_id: string | null;
  conversation_id: string | null;
  user_id: string;
  // Null once the daily purge has cleared it. Questions are kept 30 days.
  message: string | null;
  router_context: { platform?: string; posted?: boolean; skipReason?: string | null } | null;
  is_fallback: boolean | null;
  failure_mode: string | null;
  matched_handles: string[] | null;
  router_latency_ms: number | null;
  router_cache_hit: boolean | null;
  router_error: string | null;
  router_raw: unknown;
  // Pre-router classifier output. Null on pre-classifier rows.
  classification: string | null;
  // True only when the classifier said SKIP and HONOR_SKIP was on.
  router_skipped: boolean | null;
}


// PostgREST returns 200 even at its row cap. Page until empty.
// Rows in one transaction share created_at. Break ties by id or pages can skip or repeat rows.
async function pullAll<T>(table: string, query: string, what: string): Promise<T[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const rows: T[] = [];
  for (;;) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/${table}?${query}&created_at=gte.${since}&order=created_at.asc,id.asc&offset=${rows.length}`,
      {
        headers: {
          'apikey': SUPABASE_SERVICE_KEY!,
          'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
        },
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to pull ${what}: ${res.status} ${await res.text()}`);
    }
    const page = await res.json() as T[];
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

export async function pullMessages(): Promise<Message[]> {
  const raw = await pullAll<{
    id: string;
    created_at: string;
    role: string;
    // Shopify rows past 30 days keep their place in the thread but lose their words.
    content: string | null;
    model: string | null;
    input_tokens: number | null;
    output_tokens: number | null;
    discord_message_id: string | null;
    is_fallback: boolean | null;
    failure_mode: string | null;
    error_detail: string | null;
    user_id: string;
    chat_conversations: { id: string; platform: string; external_id: string | null };
  }>(
    'chat_messages',
    'select=id,created_at,role,content,model,input_tokens,output_tokens,discord_message_id,is_fallback,failure_mode,error_detail,user_id,' +
    'chat_conversations!inner(id,platform,external_id)',
    'messages',
  );

  return raw.map(r => ({
    message_id: r.id,
    created_at: r.created_at,
    platform: r.chat_conversations.platform,
    external_id: r.chat_conversations.external_id,
    conversation_id: r.chat_conversations.id,
    user_id: r.user_id,
    role: r.role as 'user' | 'assistant',
    content: r.content ?? PURGED_TEXT,
    model: r.model,
    input_tokens: r.input_tokens,
    output_tokens: r.output_tokens,
    discord_message_id: r.discord_message_id,
    is_fallback: r.is_fallback ?? false,
    failure_mode: r.failure_mode ?? null,
    error_detail: r.error_detail ?? null,
  }));
}

export async function pullRouting(): Promise<RoutingEvent[]> {
  return pullAll<RoutingEvent>(
    'chat_match_events',
    'select=created_at,message_id,conversation_id,user_id,message,router_context,is_fallback,failure_mode,matched_handles,router_latency_ms,router_cache_hit,router_error,router_raw,classification,router_skipped',
    'routing',
  );
}

// Keep this in sync with PURGED_TEXT in app/lib/chat-purge-cron.server.ts.
const PURGED_TEXT = '[removed after 30 days]';

export const routingKey = (r: RoutingEvent) => r.message_id ?? `routing-${r.created_at}-${r.conversation_id}`;

// Widget turns have no chat_messages row. YouTube writes its user row before deciding
// to answer, so including its null-message_id rows would duplicate turns.
export function routingOnlyTurns(routing: RoutingEvent[]): Message[] {
  return routing
    .filter(r => r.conversation_id && r.router_context?.platform === 'widget')
    .map(r => ({
      message_id: routingKey(r),
      created_at: r.created_at,
      platform: 'widget',
      external_id: null,
      conversation_id: r.conversation_id!,
      user_id: r.user_id,
      role: 'user' as const,
      content: r.message ?? PURGED_TEXT,
      model: null,
      input_tokens: null,
      output_tokens: null,
      discord_message_id: null,
      is_fallback: r.is_fallback ?? false,
      failure_mode: r.failure_mode,
      error_detail: null,
    }));
}


export function renderConversations(messages: Message[], routingById: Map<string, RoutingEvent>): string {
  const convMap = new Map<string, Message[]>();
  for (const m of messages) {
    if (!convMap.has(m.conversation_id)) convMap.set(m.conversation_id, []);
    convMap.get(m.conversation_id)!.push(m);
  }


  const lines: string[] = [
    `# Chat Audit — ${days} days ending ${new Date().toISOString().slice(0, 10)}`,
    ``,
    `**Total conversations:** ${convMap.size}`,
    `**Total messages:** ${messages.length}`,
    `**Widget:** ${messages.filter(m => m.platform === 'widget').length} user turns (telemetry only — questions, no replies)`,
    `**Blog chat:** ${messages.filter(m => m.platform === 'shopify' && m.role === 'user').length} user turns`,
    `**Discord:** ${messages.filter(m => m.platform === 'discord' && m.role === 'user').length} user turns`,
    `**YouTube:** ${messages.filter(m => m.platform === 'youtube' && m.role === 'user').length} user turns`,
    ``,
    `---`,
    ``,
  ];

  let convNum = 0;
  for (const [convId, msgs] of convMap) {
    convNum++;
    const platform = msgs[0].platform;
    const externalId = msgs[0].external_id;
    const firstMsg = msgs[0];

    // external_id is the Discord user ID or YouTube top-level comment ID.
    const externalLabel = platform === 'youtube' ? 'comment' : platform === 'discord' ? 'Discord' : 'id';
    lines.push(`## Conversation ${convNum} — ${platform.toUpperCase()}${externalId ? ` (${externalLabel}: ${externalId})` : ''}`);
    lines.push(`**ID:** ${convId}`);
    lines.push(`**Time:** ${firstMsg.created_at}`);
    lines.push(`**User ID:** ${firstMsg.user_id}`);
    lines.push(``);

    for (const msg of msgs) {
      const ts = new Date(msg.created_at).toISOString().slice(11, 19);
      const isFallback = msg.role === 'assistant' && servedFallback(msg);
      const badge = msg.role === 'assistant' ? assistantBadge(msg, routingById.get(msg.message_id)) : null;
      const role = msg.role === 'user'
        ? '**User**'
        : badge ? `**Assistant** · ⚠️ ${badge}` : '**Assistant**';

      const content = msg.content.length > 2000
        ? msg.content.slice(0, 2000) + `\n\n*[truncated — ${msg.content.length} chars total]*`
        : msg.content;

      lines.push(`### ${ts} — ${role}`);

      if (isFallback && (msg.failure_mode || msg.error_detail)) {
        lines.push(`*⚠️ ${msg.failure_mode ?? 'unknown'}${msg.error_detail ? `: ${msg.error_detail}` : ''}*`);
        lines.push(``);
      }

      if (msg.role === 'user') {
        const route = routingById.get(msg.message_id);
        if (route) {
          const handles = route.matched_handles?.length
            ? route.matched_handles.join(', ')
            : '∅ (no match)';
          const cacheStr = route.router_cache_hit ? 'cache hit' : 'cache miss';
          const errorStr = route.router_error ? ` ⚠️ ERROR: ${route.router_error}` : '';
          lines.push(`*Router → ${handles} (${route.router_latency_ms}ms, ${cacheStr})${errorStr}*`);
          lines.push(``);
        }
      }

      if (msg.model) {
        lines.push(`*Model: ${msg.model} | ${msg.input_tokens ?? '?'}in / ${msg.output_tokens ?? '?'}out tokens*`);
      }

      lines.push(``);
      lines.push(content);
      lines.push(``);
    }

    lines.push(`---`);
    lines.push(``);
  }

  return lines.join('\n');
}
