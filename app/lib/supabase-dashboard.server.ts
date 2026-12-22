import * as Sentry from '@sentry/react-router';
import { getCachedKlaviyoCaptureStats, type KlaviyoCaptureStats } from './klaviyo.server';
import { supabaseAdmin } from './supabase-client.server';
import { getActiveABTests, type ABCountRow } from './supabase-ab.server';
import { safeErrorFields } from './safe-error-fields.server';

// Use the service role for cross-user aggregates. Never read or surface health values.

export const DASHBOARD_WINDOW_DAYS = 30;

export interface ChatStats {
  totalConversations: number; // Includes YouTube threads.
  shopifyConversations: number;
  discordConversations: number;
  userMessages30d: number; // Answered turns across all surfaces.
  fallbacks30d: number; // Answered turns marked is_fallback after LLM failures.
  fallbackRate30d: number;   // 0..1
}

export interface ReminderStats {
  activeOptins: number;
  byProvider: { provider: string; count: number }[];
  withSends: number; // Opt-ins with at least one recorded send.
  dueSoon: number;     // Opt-ins with an item due by seven days from today, including overdue items.
}

export interface DashboardStats {
  chatMessages30d: number;
  activeChatters30d: number; // Zero if any page of user IDs failed.
  reminderOptins: number;
  klaviyoCaptures30d: number; // Zero when Klaviyo is unavailable.
  abImpressions: number;
  chat: ChatStats;
  reminders: ReminderStats;
  // Null when the Klaviyo API is unavailable.
  klaviyo: KlaviyoCaptureStats | null;
  ab: { activeTestName: string | null; impressions: number; conversions: number };
  recentChats: { platform: string; createdAt: string }[];
}

export function chatTurnStats(
  turnCount: number | null,
  rows: { user_id: string }[] | null,
  fallbackCount: number | null,
): { turns: number; activeChatters: number; fallbacks: number; fallbackRate: number } {
  const turns = turnCount ?? 0;
  const fallbacks = fallbackCount ?? 0;
  return {
    turns,
    activeChatters: new Set((rows ?? []).map((r) => r.user_id)).size,
    fallbacks,
    fallbackRate: turns > 0 ? fallbacks / turns : 0,
  };
}

// Supabase defaults to 1000 rows per PostgREST response.
const TURN_PAGE = 1000;

// Only an empty page ends the read. PostgREST can cap a page below TURN_PAGE.
async function readTurnUserIds(
  db: NonNullable<typeof supabaseAdmin>,
  windowStart: string,
): Promise<{ user_id: string }[] | null> {
  const rows: { id: string; user_id: string }[] = [];
  let afterId = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const { data } = await db
      .from('chat_match_events')
      .select('id, user_id')
      .gte('created_at', windowStart)
      .gt('id', afterId)
      .order('id', { ascending: true })
      .limit(TURN_PAGE);
    if (!data) return null;
    if (!data.length) return rows;
    rows.push(...data);
    afterId = data[data.length - 1].id;
  }
}

export interface ReminderOptinRow {
  provider: string | null;
  last_sent: Record<string, string> | null;
  schedule: { dueAt: string }[] | null;
}

export function aggregateReminderOptins(
  rows: ReminderOptinRow[] | null,
  todayStr: string,
): Omit<ReminderStats, 'activeOptins'> {
  const dueCutoff = new Date(`${todayStr}T00:00:00Z`);
  dueCutoff.setUTCDate(dueCutoff.getUTCDate() + 7);
  const dueCutoffStr = dueCutoff.toISOString().slice(0, 10);

  const providerCounts = new Map<string, number>();
  let withSends = 0;
  let dueSoon = 0;
  for (const r of rows || []) {
    const provider = r.provider || 'unknown';
    providerCounts.set(provider, (providerCounts.get(provider) ?? 0) + 1);
    if (r.last_sent && Object.keys(r.last_sent).length > 0) withSends++;
    if ((r.schedule || []).some((item) => item.dueAt <= dueCutoffStr)) dueSoon++;
  }
  return {
    byProvider: Array.from(providerCounts.entries())
      .map(([provider, count]) => ({ provider, count }))
      .sort((a, b) => b.count - a.count),
    withSends,
    dueSoon,
  };
}

export async function getDashboardStats(): Promise<DashboardStats> {
  if (!supabaseAdmin) {
    throw new Error('Supabase admin client not configured');
  }

  const windowStart = new Date(
    Date.now() - DASHBOARD_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const todayStr = new Date().toISOString().slice(0, 10);

  const [
    convTotalRes,
    convDiscordRes,
    convShopifyRes,
    chatTurnsRes,
    turnUserIds,
    chatFallbacksRes,
    optinRes,
    recentChatRes,
    activeTests,
    klaviyoSettled,
  ] = await Promise.all([
    supabaseAdmin.from('chat_conversations').select('*', { count: 'exact', head: true }),
    supabaseAdmin
      .from('chat_conversations')
      .select('*', { count: 'exact', head: true })
      .eq('platform', 'discord'),
    supabaseAdmin
      .from('chat_conversations')
      .select('*', { count: 'exact', head: true })
      .eq('platform', 'shopify'),
    supabaseAdmin
      .from('chat_match_events')
      .select('*', { count: 'exact', head: true })
      .gte('created_at', windowStart),
    readTurnUserIds(supabaseAdmin, windowStart),
    supabaseAdmin
      .from('chat_match_events')
      .select('*', { count: 'exact', head: true })
      .eq('is_fallback', true)
      .gte('created_at', windowStart),
    // An empty schedule is a tombstone. The exact count covers all live rows.
    // The breakdown covers only the first PostgREST page.
    supabaseAdmin
      .from('reminder_optin_v2')
      .select('provider, last_sent, schedule', { count: 'exact' })
      .neq('schedule', '[]'),
    // Platform and timestamp only; never read chat content.
    supabaseAdmin
      .from('chat_conversations')
      .select('platform, created_at')
      .order('created_at', { ascending: false })
      .limit(8),
    getActiveABTests().catch(() => []),
    getCachedKlaviyoCaptureStats().then(
      (value) => ({ ok: true as const, value }),
      (error) => {
        console.error('Klaviyo dashboard stats error:', safeErrorFields(error));
        Sentry.captureException(error, { tags: { feature: 'klaviyo_dashboard' } });
        return { ok: false as const };
      },
    ),
  ]);
  const activeTest = activeTests[0] ?? null;
  const klaviyo: KlaviyoCaptureStats | null = klaviyoSettled.ok ? klaviyoSettled.value : null;

  const chat30d = chatTurnStats(chatTurnsRes.count, turnUserIds, chatFallbacksRes.count);
  const reminderAgg = aggregateReminderOptins(
    optinRes.data as ReminderOptinRow[] | null,
    todayStr,
  );
  const activeOptins = optinRes.count ?? optinRes.data?.length ?? 0;

  let abImpressions = 0;
  let abConversions = 0;
  let activeTestName: string | null = null;
  if (activeTest) {
    activeTestName = activeTest.name;
    const { data: counts } = await supabaseAdmin.rpc('get_ab_test_counts', {
      p_test_id: activeTest.id,
    });
    for (const row of (counts ?? []) as ABCountRow[]) {
      if (row.event_type === 'impression') abImpressions += Number(row.count);
      else if (row.event_type === 'conversion') abConversions += Number(row.count);
    }
  }

  const totalConversations = convTotalRes.count ?? 0;
  const discordConversations = convDiscordRes.count ?? 0;

  return {
    chatMessages30d: chat30d.turns,
    activeChatters30d: chat30d.activeChatters,
    reminderOptins: activeOptins,
    klaviyoCaptures30d: klaviyo?.last30d ?? 0,
    abImpressions,
    chat: {
      totalConversations,
      shopifyConversations: convShopifyRes.count ?? 0,
      discordConversations,
      userMessages30d: chat30d.turns,
      fallbacks30d: chat30d.fallbacks,
      fallbackRate30d: chat30d.fallbackRate,
    },
    reminders: { activeOptins, ...reminderAgg },
    klaviyo,
    ab: { activeTestName, impressions: abImpressions, conversions: abConversions },
    recentChats: (recentChatRes.data ?? []).map(
      (r: { platform: string | null; created_at: string }) => ({
        platform: r.platform || 'shopify',
        createdAt: r.created_at,
      }),
    ),
  };
}
