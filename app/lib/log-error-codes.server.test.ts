/**
 * US-15 AC7e: a failed database call is logged and reported by its code.
 * Every query here fails with one synthetic code and text.
 */
import * as Sentry from '@sentry/react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const failure = { data: null, error: { code: '57014', message: 'synthetic text' } };
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('../shopify.server', () => ({ authenticate: {} }));
vi.mock('./youtube-bot-config.server', async (real) => ({ ...await real<object>(), BOT_PROFILE_ID: 'bot' }));
vi.mock('./discord-bot-config.server', async (real) => ({ ...await real<object>(), DISCORD_BOT_PROFILE_ID: 'bot' }));
vi.mock('./supabase-client.server', () => {
  const query: object = new Proxy({}, {
    get: (_, key) => (key === 'then' ? (done: (v: unknown) => void) => done(failure) : () => query),
  });
  return { supabaseAdmin: query };
});

import { persistConversation } from './discord-bot-persist.server';
import { loadConversationForReply, loadRecentConversation } from './discord-bot-history.server';
import { recordFeedbackSubmission } from './product-events.server';
import { cancelByToken, deleteByEmail, enrolByEmail, getOptinsBatch, purgeTombstones, recordSent, unsubscribeByToken, updateScheduleByToken, upsertVerifiedOptin } from './reminder-v2.server';
import { stampReminderDay } from './reminder-v2-day-stamp.server';
import { getCustomerOrders } from './route-helpers.server';
import { createABTest, getABTestResults } from './supabase-ab.server';
import { endCronLock, tryAcquireCronLock } from './supabase-cron-lock.server';
import { persistYouTubeTurn } from './youtube-bot-store.server';

const now = new Date('2026-08-28T08:00:00Z');
const logged: unknown[] = [];
beforeEach(() => {
  logged.length = 0;
  vi.mocked(Sentry.captureException).mockReset();
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args); });
});
afterEach(() => { vi.restoreAllMocks(); });

const reports = () => vi.mocked(Sentry.captureException).mock.calls.map(([, hint]) => (hint as { extra: { dbError: unknown } }).extra.dbError);

it.each<[string, () => Promise<unknown>, unknown]>([
  ['Failed to record feedback submission:', () => recordFeedbackSubmission('a@example.invalid', 'm', null), false],
  ['Failed to create AB test:', () => createABTest('t', 'x' as never, []), null],
  ['Failed to fetch AB event counts:', () => getABTestResults({ id: 't', variants: [] } as never), null],
  ['Discord: failed to look up reply-parent message:', () => loadConversationForReply({ reference: { messageId: '1' } } as never, 'u'), { conversationId: null, history: [] }],
  ['Discord: recent-conversation lookup failed:', () => loadRecentConversation('u'), { conversationId: null, history: [] }],
  ['Error acquiring cron lock (trending_cron):', () => tryAcquireCronLock('m', '2026-08-28', 'trending_cron', { now, stuckCutoff: now }).catch(() => 'threw'), 'threw'],
  ['Could not mark cron lock failed (trending_cron):', () => endCronLock('m', '2026-08-28', 'trending_cron', now, 'failed', now), undefined],
])('US-15 AC7e: "%s" logs the code, and the caller gets the same answer', async (words, run, answer) => {
  expect(await run()).toEqual(answer);
  expect(logged).toEqual([[words, { code: '57014' }]]);
});

it.each<[string, () => Promise<unknown>]>([
  ['reminder_optin_v2 lookup failed', () => enrolByEmail('a@example.invalid', 'dropbox', [])],
  ['reminder_optin_v2 write failed', () => upsertVerifiedOptin('a@example.invalid', [])],
  ['reminder_optin_v2 token lookup failed', () => updateScheduleByToken('t', [])],
  ['reminder_optin_v2 unsubscribe lookup failed', () => unsubscribeByToken('t')],
  ['reminder_optin_v2 delete failed', () => cancelByToken('t', 'a@example.invalid')],
  ['reminder_optin_v2 delete-by-email failed', () => deleteByEmail('a@example.invalid')],
  ['reminder_optin_v2 select failed', () => getOptinsBatch(1, null)],
  ['reminder_optin_v2 tombstone select failed', () => purgeTombstones(now.getTime())],
  ['reminder_optin_v2 recordSent failed', () => recordSent('1', {})],
  ['reminder_optin_v2 day-stamp read failed', () => stampReminderDay('1', '2026-08-28')],
])('US-15 AC7e: "%s" is thrown with the code', async (words, run) => {
  const error = await run().catch((e: unknown) => e);
  expect(error).toEqual(new Error(`${words}: 57014`));
});

it.each([
  [[{ message: 'synthetic text', extensions: { code: 'ACCESS_DENIED' } }, { message: 'synthetic text' }], [{ code: 'ACCESS_DENIED' }, { code: 'unknown' }]],
  ['synthetic text', [{ code: 'unknown' }]],
])('US-15 AC7e: an order lookup logs the code of each GraphQL error', async (errors, codes) => {
  const admin = { graphql: async () => ({ json: async () => ({ errors }) }) };
  expect(await getCustomerOrders(admin as never, '1')).toBe('');
  expect(logged).toEqual([['Order GraphQL errors:', codes]]);
});

it('US-15 AC7e: a Discord or YouTube row that fails to save is reported by its code', async () => {
  const turn = { userMessage: 'q', assistantContent: 'a', assistantDiscordMessageIds: [], contextRecent: [], classifier: { classification: 'ROUTE' }, usage: {}, routerResult: null };
  await persistConversation({ ...turn, conversationId: null } as never);
  await persistConversation({ ...turn, conversationId: 'c' } as never);
  await persistConversation({ ...turn, conversationId: 'c', silent: true } as never);
  await persistYouTubeTurn({ thread: { text: 'q', topLevelCommentId: '1' }, outcome: {}, postedYoutubeId: null } as never);
  expect(reports()).toEqual(Array(5).fill({ code: '57014' }));
});
