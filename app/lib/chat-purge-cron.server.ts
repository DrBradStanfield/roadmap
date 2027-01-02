import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { archiveQuestions, type ArchiveCounts, type Held } from './chat-question-archive.server';
import { dailyCron, MACHINE_LABEL } from './daily-cron.server';
import { utcNowParts } from './cron-helpers.server';
import { recordServerEvent } from './product-events.server';
import { safeErrorWords } from './safe-error-fields.server';

const TARGET_HOUR_UTC = 4;

// The audit needs only recent traffic. Router output can quote the question back.
export const PURGE_AFTER_DAYS = 30;
// 100 ids keep the update URL near 3.7 KB, under common gateway limits.
const BATCH_SIZE = 100;
// 150 skipped ids stay near 6.1 KB once URL-encoded, under the common 8 KB request-line limit.
const STUCK_SKIP_MAX = 150;

// YouTube turns are public comments.
export const PURGED_PLATFORMS = ['shopify', 'discord'];

// Transcript readers substitute this for purged messages.
export const PURGED_TEXT = '[removed after 30 days]';

// Questions held in memory per run. Extras count as skipped.
export const ARCHIVE_MAX_QUESTIONS = 200;
export const ARCHIVED_PLATFORMS = ['shopify', 'widget'];
const ARCHIVED_CLASSIFICATIONS = ['ROUTE', 'MEASUREMENT'];

// Counts only, never text.
export interface PurgeCounts {
  matchEvents: number;
  messages: number;
  conversations: number;
  // Null when the archive is off.
  archive: ArchiveCounts | null;
  // Rows selected again after their blank was sent, still holding text past its window.
  didNotBlank: number;
}

// Keep the surface name and YouTube ids. Only these keys hold questions.
const QUESTION_KEYS = ['first', 'recent'];

export async function purgeOldChatText(now: Date = new Date()): Promise<PurgeCounts> {
  const admin = supabaseAdmin;
  if (!admin) return { matchEvents: 0, messages: 0, conversations: 0, archive: null, didNotBlank: 0 };
  const cutoff = new Date(now.getTime() - PURGE_AFTER_DAYS * 86400_000).toISOString();
  // Select `message` only when archiving is on.
  const held: Held | null = process.env.CHAT_QUESTION_ARCHIVE === 'on' ? { questions: [], eligible: 0, ids: new Set() } : null;
  const stuck: Stuck = { ids: new Set(), capReached: false };
  const end = { onNoProgress: 'end', stuck } as const;
  let counts;
  try {
    counts = {
      matchEvents: await purgeMatchEvents(admin, cutoff, held, end),
      // Without `!inner`, PostgREST would return every message and merely null the embed.
      messages: await purgeInBatches(
        'chat message',
        (skip) =>
          skipping(
            admin
              .from('chat_messages')
              .select('id, chat_conversations!inner(platform)')
              .in('chat_conversations.platform', PURGED_PLATFORMS)
              .lt('created_at', cutoff)
              .not('content', 'is', null),
            skip,
          ).limit(BATCH_SIZE),
        (rows) => admin.from('chat_messages').update({ content: null }).in('id', rows.map((r) => r.id)),
        end,
      ),
      // The title contains the first words of the question. Its clock starts at the last turn.
      conversations: await purgeInBatches(
        'chat title',
        (skip) =>
          skipping(
            admin
              .from('chat_conversations')
              .select('id')
              .in('platform', PURGED_PLATFORMS)
              .lt('updated_at', cutoff)
              .not('title', 'is', null),
            skip,
          ).limit(BATCH_SIZE),
        (rows) => admin.from('chat_conversations').update({ title: null }).in('id', rows.map((r) => r.id)),
        end,
      ),
    };
  } finally {
    // Report a count, never an id or the text.
    if (stuck.ids.size) reportDidNotBlank(stuck);
  }
  // Archive only after every pass so archiving cannot delay or undo the purge.
  return { ...counts, archive: held && (await archiveQuestions(held)), didNotBlank: stuck.ids.size };
}

// Text past its window needs review. If the skip cap stopped a pass,
// rows behind the stuck ones may be unreached.
function reportDidNotBlank({ ids, capReached }: Stuck): void {
  Sentry.captureMessage('Chat text purge: rows did not blank', {
    level: 'error',
    tags: { feature: 'chat_text_purge', stuck_rows: ids.size, ...(capReached && { stuck_cap_reached: true }) },
  });
}

interface Stuck {
  ids: Set<string>;
  capReached: boolean;
}

type OnNoProgress = { onNoProgress: 'end'; stuck: Stuck } | { onNoProgress: 'throw' };

function skipping<Q extends { not: (column: 'id', operator: 'in', value: string) => unknown }>(query: Q, ids: string[]): Q {
  return ids.length ? (query.not('id', 'in', `(${ids.join(',')})`) as Q) : query;
}

interface Fallible {
  error: { message: string } | null;
  status: number;
}

// Skip stuck rows so they cannot hide rows behind them.
// A user's explicit delete must fail loudly on no progress.
async function purgeInBatches<T extends { id: string }>(
  label: string,
  stale: (skip: string[]) => PromiseLike<Fallible & { data: T[] | null }>,
  clear: (rows: T[]) => PromiseLike<Fallible>,
  mode: OnNoProgress,
): Promise<number> {
  let cleared = 0;
  const sent = new Set<string>();
  const skip: string[] = [];
  for (;;) {
    const { data, error, status } = await stale(skip);
    if (error) throw new Error(`${label} purge select failed: ${safeErrorWords(error, status)}`);
    if (!data?.length) return cleared;
    const back = data.filter((r) => sent.has(r.id));
    if (mode.onNoProgress === 'end') for (const r of back) mode.stuck.ids.add(r.id);
    if (back.length === data.length) {
      if (mode.onNoProgress === 'throw') throw new Error(`${label} purge made no progress`);
      if (skip.length + back.length > STUCK_SKIP_MAX) {
        mode.stuck.capReached = true;
        return cleared;
      }
      skip.push(...back.map((r) => r.id));
      continue;
    }
    for (const r of data) sent.add(r.id);

    const { error: updateError, status: updateStatus } = await clear(data);
    if (updateError) throw new Error(`${label} purge update failed: ${safeErrorWords(updateError, updateStatus)}`);
    cleared += data.length;
  }
}

// A null `message` can still leave question text in `router_raw` or `router_error`.
const HOLDS_TEXT = 'message.not.is.null,router_raw.not.is.null,router_error.not.is.null';

interface MatchEventRow {
  id: string;
  router_context: Record<string, unknown> | null;
  created_at?: string;
  message?: string | null;
  classification?: string | null;
  conversation_id?: string | null;
}

// Clear every field in one statement. HOLDS_TEXT would miss a half-cleared row
// with question text only in `router_context`.
async function clearMatchEventRows(admin: NonNullable<typeof supabaseAdmin>, rows: MatchEventRow[]): Promise<Fallible> {
  for (const row of rows) {
    const context = { ...row.router_context };
    for (const key of QUESTION_KEYS) delete context[key];
    const { error, status } = await admin
      .from('chat_match_events')
      .update({
        message: null,
        router_raw: null,
        router_error: null,
        router_context: row.router_context === null ? null : context,
      })
      .eq('id', row.id);
    if (error) return { error, status };
  }
  return { error: null, status: 0 };
}

const HELD_COLUMNS = 'id, router_context, created_at, message, classification, conversation_id';

function purgeMatchEvents(admin: NonNullable<typeof supabaseAdmin>, cutoff: string, held: Held | null, mode: OnNoProgress): Promise<number> {
  return purgeInBatches(
    'chat text',
    (skip) =>
      skipping(
        admin
          .from('chat_match_events')
          .select(held ? HELD_COLUMNS : 'id, router_context')
          .lt('created_at', cutoff)
          .or(HOLDS_TEXT),
        skip,
      )
        .returns<MatchEventRow[]>()
        .limit(BATCH_SIZE),
    async (rows: MatchEventRow[]) => {
      const cleared = await clearMatchEventRows(admin, rows);
      return held && !cleared.error ? holdBlanked(admin, rows, held) : cleared;
    },
    mode,
  );
}

// An update can match nothing without error. Hold only rows confirmed blank,
// never rows another writer deleted.
async function holdBlanked(admin: NonNullable<typeof supabaseAdmin>, rows: MatchEventRow[], held: Held): Promise<Fallible> {
  const { data, error, status } = await admin
    .from('chat_match_events')
    .select('id')
    .in('id', rows.map((r) => r.id))
    .is('message', null)
    .is('router_raw', null)
    .is('router_error', null)
    .limit(rows.length);
  if (error) return { error, status };
  const blank = new Set((data ?? []).map((r: { id: string }) => r.id));
  holdQuestions(rows.filter((r) => blank.has(r.id)), held);
  return { error: null, status: 0 };
}

// Use only the row's own question, never `first` or `recent`, to avoid duplicates.
function holdQuestions(rows: MatchEventRow[], held: Held): void {
  for (const row of rows) {
    if (held.ids.has(row.id)) continue;
    held.ids.add(row.id);
    const platform = row.router_context?.platform;
    if (
      typeof platform !== 'string' || !ARCHIVED_PLATFORMS.includes(platform) ||
      !row.classification || !ARCHIVED_CLASSIFICATIONS.includes(row.classification) ||
      !row.message || !row.created_at
    ) continue;
    held.eligible++;
    if (held.questions.length < ARCHIVE_MAX_QUESTIONS) {
      held.questions.push({ platform, week: mondayOf(row.created_at), text: row.message, conversationId: row.conversation_id ?? null });
    }
  }
}

// The caller must check ownership. Blank match events now so deleted chats are never copied.
export function clearConversationMatchEvents(conversationId: string, userId: string): Promise<number> {
  const admin = supabaseAdmin;
  if (!admin) return Promise.resolve(0);
  return purgeInBatches(
    'deleted chat text',
    () =>
      admin
        .from('chat_match_events')
        .select('id, router_context')
        .eq('conversation_id', conversationId)
        .eq('user_id', userId)
        .or(HOLDS_TEXT)
        .limit(BATCH_SIZE),
    (rows) => clearMatchEventRows(admin, rows),
    { onNoProgress: 'throw' },
  );
}

// UTC Monday, YYYY-MM-DD.
function mondayOf(iso: string): string {
  const day = new Date(iso);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

// Log counts only, never text.
export async function purgeDay(lockedAt: Date): Promise<string> {
  const cleared = await purgeOldChatText(lockedAt);
  const { archive } = cleared;
  if (archive) await recordServerEvent('chat_question_archived', { ...archive });
  return (
    `Chat text purge (older than ${PURGE_AFTER_DAYS} days): ${cleared.matchEvents} match events, ` +
    `${cleared.messages} messages, ${cleared.conversations} conversation titles; ` +
    (archive
      ? `questions archived: ${archive.eligible} eligible, ${archive.kept} kept, ${archive.skipped} skipped`
      : 'question archive off') +
    `; ${cleared.didNotBlank} rows did not blank`
  );
}

const cron = dailyCron({
  label: 'Chat text purge cron',
  feature: 'chat_text_purge_cron',
  lockName: 'chat_text_purge',
  shared: true,
  targetHour: TARGET_HOUR_UTC,
  clock: utcNowParts,
  startLog: `Chat text purge cron started (first tick ≥ ${TARGET_HOUR_UTC}:00 UTC daily, machine: ${MACHINE_LABEL})`,
  run: (_todayStr, lockedAt) => purgeDay(lockedAt),
});
export const startChatPurgeCron = cron.start;
export const stopChatPurgeCron = cron.stop;

startChatPurgeCron();
