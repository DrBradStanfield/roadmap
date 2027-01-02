/**
 * US-15 AC7e: a failed database call is logged and reported by its code, with
 * the reply's HTTP status. The app's own Supabase client runs over a stubbed
 * fetch: a coded error, a 504 page without a code, and a lost connection.
 */
import * as Sentry from '@sentry/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  for (const key of ['SUPABASE_SERVICE_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_JWT_SECRET']) process.env[key] = 'synthetic';
  process.env.SUPABASE_URL = 'https://db.example.invalid';
});
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('../shopify.server', () => ({ authenticate: {} }));
vi.mock('./youtube-bot-config.server', async (real) => ({ ...await real<object>(), BOT_PROFILE_ID: 'bot' }));
vi.mock('./discord-bot-config.server', async (real) => ({ ...await real<object>(), DISCORD_BOT_PROFILE_ID: 'bot' }));

import { purgeOldChatText } from './chat-purge-cron.server';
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
const item = { category: 'c', label: 'l', dueAt: '2026-09-01' };
const logged: unknown[] = [];
let fails = /./; // Which `METHOD url` gets the failing reply.
let failure: () => Response;
const page = (status: number) => () => new Response('synthetic text', { status });

const REPLIES = [
  { reply: 'a coded error', fail: () => Response.json({ code: '57014', message: 'synthetic text' }, { status: 400 }), words: '57014', fields: { code: '57014', status: 400 } },
  { reply: 'a 504 page', fail: page(504), words: 'unknown 504', fields: { code: 'unknown', status: 504 } },
  { reply: 'a lost connection', fail: () => { throw new TypeError('synthetic text'); }, words: 'unknown', fields: { code: 'unknown' } },
];
// These calls answer a 504 or a lost connection with their own fixed words, so they get a 429 page.
const CONFIRMED = /AB test:|unsubscribe lookup|tombstone failed/;

beforeEach(() => {
  logged.length = 0;
  fails = /./;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.mocked(Sentry.captureException).mockReset();
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args); });
  vi.stubGlobal('fetch', async (url: string, { method = 'GET' }: RequestInit = {}) => {
    if (fails.test(`${method} ${url}`)) return failure();
    if (method === 'POST') return Response.json({ code: '23505', message: 'synthetic text' }, { status: 409 });
    if (method !== 'GET') return new Response(null, { status: 204 });
    return Response.json([{ id: '1', conversation_id: '1', provider: 'dropbox', attempting_on: null, schedule: url.includes('schedule=eq.') ? [] : [item] }]);
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** Runs a call past the client's own waits between repeated reads. */
async function settle(run: () => Promise<unknown>): Promise<unknown> {
  let done = false;
  const answer = run().catch((e: unknown) => e).finally(() => { done = true; });
  while (!done) await vi.advanceTimersByTimeAsync(500);
  return answer;
}

describe.each(REPLIES)('US-15 AC7e: $reply', ({ fail, words: code, fields }) => {
  function use(name: string, which = /./) {
    fails = which;
    const swap = CONFIRMED.test(name) && code !== '57014';
    failure = swap ? page(429) : fail;
    return swap ? { code: 'unknown 429', fields: { code: 'unknown', status: 429 } } : { code, fields };
  }

  it.each<[string, () => Promise<unknown>, unknown, RegExp?]>([
    ['Failed to record feedback submission:', () => recordFeedbackSubmission('a@example.invalid', 'm', null), false],
    ['Failed to create AB test:', () => createABTest('t', 'x' as never, []), null],
    ['Failed to fetch AB event counts:', () => getABTestResults({ id: 't', variants: [] } as never), null],
    ['Discord: failed to look up reply-parent message:', () => loadConversationForReply({ reference: { messageId: '1' } } as never, 'u'), { conversationId: null, history: [] }],
    ['Discord: recent-conversation lookup failed:', () => loadRecentConversation('u'), { conversationId: null, history: [] }],
    ['Discord: failed to load conversation history:', () => loadRecentConversation('u'), { conversationId: '1', history: [] }, /chat_messages/],
    ['Error acquiring cron lock (trending_cron):', () => tryAcquireCronLock('m', '2026-08-28', 'trending_cron', { now, stuckCutoff: now }).catch(() => 'threw'), 'threw'],
    ['Could not verify cron lock state (trending_cron):', () => tryAcquireCronLock('m', '2026-08-28', 'trending_cron', { now, stuckCutoff: now }).catch(() => 'threw'), 'threw', /^GET/],
    ['Could not mark cron lock failed (trending_cron):', () => endCronLock('m', '2026-08-28', 'trending_cron', now, 'failed', now), undefined],
  ])('"%s" logs the code and status, and the caller gets the same answer', async (words, run, answer, which) => {
    const expected = use(words, which);
    expect(await settle(run)).toEqual(answer);
    expect(logged).toEqual([[words, expected.fields]]);
  });

  it.each<[string, () => Promise<unknown>, RegExp?]>([
    ['reminder_optin_v2 lookup failed', () => enrolByEmail('a@example.invalid', 'dropbox', [])],
    ['reminder_optin_v2 refresh failed', () => enrolByEmail('a@example.invalid', 'dropbox', []), /^PATCH/],
    ['reminder_optin_v2 write failed', () => upsertVerifiedOptin('a@example.invalid', [])],
    ['reminder_optin_v2 rotate failed', () => upsertVerifiedOptin('a@example.invalid', []), /^PATCH/],
    ['reminder_optin_v2 refresh failed', () => upsertVerifiedOptin('a@example.invalid', []), /^PATCH.*provider=eq/],
    ['reminder_optin_v2 lookup failed', () => upsertVerifiedOptin('a@example.invalid', []), /^GET/],
    ['reminder_optin_v2 token lookup failed', () => updateScheduleByToken('t', [])],
    ['reminder_optin_v2 update failed', () => updateScheduleByToken('t', []), /^PATCH/],
    ['reminder_optin_v2 unsubscribe lookup failed', () => unsubscribeByToken('t')],
    ['reminder_optin_v2 tombstone failed', () => unsubscribeByToken('t'), /^PATCH/],
    ['reminder_optin_v2 delete failed', () => cancelByToken('t', 'a@example.invalid')],
    ['reminder_optin_v2 delete-by-email failed', () => deleteByEmail('a@example.invalid')],
    ['reminder_optin_v2 select failed', () => getOptinsBatch(1, null)],
    ['reminder_optin_v2 tombstone select failed', () => purgeTombstones(now.getTime())],
    ['reminder_optin_v2 tombstone delete failed', () => purgeTombstones(now.getTime()), /^DELETE/],
    ['reminder_optin_v2 recordSent failed', () => recordSent('1', {})],
    ['reminder_optin_v2 day-stamp read failed', () => stampReminderDay('1', '2026-08-28')],
    ['reminder_optin_v2 day-stamp write failed', () => stampReminderDay('1', '2026-08-28'), /^PATCH/],
    ['chat text purge select failed', () => purgeOldChatText(now)],
    ['chat text purge update failed', () => purgeOldChatText(now), /^PATCH/],
    ['chat text purge update failed', () => { vi.stubEnv('CHAT_QUESTION_ARCHIVE', 'on'); return purgeOldChatText(now); }, /^GET.*[?&]message=is.null/],
  ])('"%s" is thrown with the code, or with the status when there is none', async (words, run, which) => {
    const expected = use(words, which);
    expect(await settle(run)).toEqual(new Error(`${words}: ${expected.code}`));
  });

  it('a Discord or YouTube row that fails to save is reported by its code and status', async () => {
    const turn = { userMessage: 'q', assistantContent: 'a', assistantDiscordMessageIds: [], contextRecent: [], classifier: { classification: 'ROUTE' }, usage: {}, routerResult: null };
    const youtube = { thread: { text: 'q', topLevelCommentId: '1' }, outcome: { completion: { content: 'a', usage: {} } }, postedYoutubeId: null };
    use('rows');
    await settle(() => persistConversation({ ...turn, conversationId: null } as never));
    await settle(() => persistConversation({ ...turn, conversationId: 'c' } as never));
    await settle(() => persistConversation({ ...turn, conversationId: 'c', silent: true } as never));
    await settle(() => persistYouTubeTurn(youtube as never));
    use('rows', /^POST/);
    await settle(() => persistYouTubeTurn(youtube as never));
    const reports = vi.mocked(Sentry.captureException).mock.calls.map(([, hint]) => (hint as { extra: { dbError: unknown } }).extra.dbError);
    expect(reports).toEqual(Array(8).fill(fields));
  });
});

it.each([
  [[{ message: 'synthetic text', extensions: { code: 'ACCESS_DENIED' } }, { message: 'synthetic text' }], [{ code: 'ACCESS_DENIED' }, { code: 'unknown' }]],
  ['synthetic text', [{ code: 'unknown' }]],
])('US-15 AC7e: an order lookup logs the code of each GraphQL error', async (errors, codes) => {
  const admin = { graphql: async () => ({ json: async () => ({ errors }) }) };
  expect(await getCustomerOrders(admin as never, '1')).toBe('');
  expect(logged).toEqual([['Order GraphQL errors:', codes]]);
});
