import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Sentry from '@sentry/react-router';

// US-15 AC110: the chat reads the plain record, never the plan, through the real
// route and the real getChatCompletion, with only the network, database and
// classifier stubbed. run_roadmap is never offered; a call the model sends anyway
// runs nothing, and no usage event is written. The stated values never reach
// chat_timing, Sentry, the chat_match_events row or any log.

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  auth: vi.fn(),
  productEvents: [] as Array<Record<string, unknown>>,
}));
vi.mock('../lib/route-helpers.server', async (original) => ({
  ...await original<typeof import('../lib/route-helpers.server')>(),
  getAuthenticatedUser: mocks.auth,
}));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
// api.chat.ts imports these from their defining modules (S-14).
const supa = vi.hoisted(() => ({
  logAudit: vi.fn(),
  createUserClient: vi.fn(() => ({ from: mocks.from })),
  getOrCreateGuestSession: vi.fn(async () => ({ sessionId: '87654321-4321-4321-8321-cba987654321', sessionToken: 'tok' })),
  GuestRateLimitError: class extends Error {},
}));
vi.mock('../lib/supabase-identity.server', async (o) => ({ ...await o<object>(), logAudit: supa.logAudit }));
vi.mock('../lib/supabase-guest.server', async (o) => ({ ...await o<object>(), getOrCreateGuestSession: supa.getOrCreateGuestSession, GuestRateLimitError: supa.GuestRateLimitError }));
vi.mock('../lib/supabase-client.server', () => ({
  supabaseAdmin: { from: () => ({ insert: async (row: Record<string, unknown>) => { mocks.productEvents.push(row); return { error: null }; } }) },
  createUserClient: supa.createUserClient,
}));
vi.mock('../lib/chat-router.server', async (original) => ({
  ...await original<typeof import('../lib/chat-router.server')>(),
  routeQuery: vi.fn(), reportRouterFailure: vi.fn(),
}));
vi.mock('../lib/chat-classifier.server', () => ({
  classifyMessage: async () => ({ routerSkipped: true, classification: 'SKIP', latencyMs: 0 }),
  shouldFireRouter: () => false,
}));

process.env.ANTHROPIC_API_KEY ??= 'sk-test-dummy';

import { action } from './api.chat';
import { reportedToCanonical } from '../../packages/health-core/src/units-reported';

const question = 'analyse my data: LDL 169 mg/dL, weight 83.7 kg, HDL 1.23 mmol';
const PROFILE = { unitSystem: 'si', medications: [], screenings: [], sex: 'male', heightCm: 181, birthYear: 1969, birthMonth: 8, ldlC: 2.6 };
const STATED = { values: [
  { field: 'ldlC', value: 169, unit: 'mg/dL' },
  { field: 'weightKg', value: 83.7, unit: 'kg' },
  { field: 'hdlC', value: 1.23, unit: 'mmol' }, // not a unit the table knows: rejected
] };
const ANSWER = 'This chat does not grade results. These values are not saved.';
const RUN = { type: 'tool_use', id: 'toolu_run', name: 'run_roadmap', input: STATED };
const SUSPECT = { type: 'tool_use', id: 'toolu_v', name: 'propose_field_edit', input: { field: 'ldlC', value: 3.4, unit: 'mg/dL' } };
// What only the plan would compute: the SI LDL, and the plan's keys.
const PLAN_OUTPUT = [String(reportedToCanonical('ldl', 169, 'mg/dL')!.valueSI), 'currentSuggestions', 'missingInputs', 'bmiCategory'];
const TOOL_INPUT = ['169', '83.7', '1.23', 'mg/dL'];
/** Random ids (UUIDs, Sentry event and trace ids) can contain '169' by chance: strip them before looking for a value. */
const withoutIds = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[0-9a-f]{16,}\b/gi, '<id>');
let inserts: Array<{ table: string; row: Record<string, unknown> }>;
let envelopes: unknown[];
let consoleCalls: () => string;
type Body = { system: Array<{ text: string }>; tools: Array<{ name: string }>; messages: Array<{ content: Array<{ type: string; tool_use_id: string; content: string }> }> };
let anthropicBodies: Body[];

beforeEach(() => {
  inserts = [];
  envelopes = [];
  mocks.productEvents = [];
  anthropicBodies = [];
  mocks.auth.mockResolvedValue({ client: { from: mocks.from }, userId: '12345678-1234-4234-8234-123456789abc', customerId: null, admin: null });
  mocks.from.mockReset().mockImplementation((table: string) => {
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'single', 'update', 'delete']) query[method] = () => query;
    query.insert = (row: Record<string, unknown>) => { inserts.push({ table, row }); return query; };
    query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve, reject);
    return query;
  });
  const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  consoleCalls = () => JSON.stringify(spies.map((s) => s.mock.calls));
  const reply = (stop_reason: string, content: unknown[]) => new Response(JSON.stringify({
    content, stop_reason, usage: { input_tokens: 7, output_tokens: 3 },
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    anthropicBodies.push(JSON.parse(init.body));
    return anthropicBodies.length === 1
      ? reply('tool_use', [RUN, SUSPECT])
      : reply('end_turn', [{ type: 'text', text: ANSWER }]);
  }));
  Sentry.init({
    dsn: 'https://public@example.invalid/1', defaultIntegrations: false,
    transport: () => ({ send: async (envelope) => { envelopes.push(envelope); return { statusCode: 200 }; }, flush: async () => true }),
  });
});

afterEach(async () => { await Sentry.close(); vi.unstubAllGlobals(); vi.resetAllMocks(); vi.restoreAllMocks(); });

async function post(body: Record<string, unknown>) {
  const request = new Request('https://drstanfield.com/api/chat?logged_in_customer_id=123', {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  const res = await action({ request, params: {} } as Parameters<typeof action>[0]);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  return res;
}

describe('US-15 AC110: the chat never runs the plan, and a tool round keeps the values out of every log', () => {
  it('the system prompt carries the record with no plan, and run_roadmap is never offered', async () => {
    await post({ message: question, localFirst: true, canApplyEdits: true, canApplyProfileEdits: true, guestInputs: PROFILE });
    const data = (anthropicBodies[0].system as Array<{ text: string }>).find((b) => b.text.startsWith('## Current User Health Data'))!.text;
    expect(data).toContain('latestValues');
    for (const key of ['currentSuggestions', 'missingInputs', 'bmiCategory']) expect(data).not.toContain(key);
    expect(anthropicBodies[0].tools.map((t: { name: string }) => t.name)).toEqual(['propose_field_edit', 'propose_medication_edit', 'propose_profile_edit']);
  });

  it('a run_roadmap call sent anyway runs no plan: its tool_result is the form stub, beside the unit ask', async () => {
    const res = await post({ message: question, localFirst: true, canApplyEdits: true, guestInputs: PROFILE });
    const reply = await res.json();
    expect(reply.content).toBe(ANSWER);
    expect(reply.isFallback).toBe(false);
    expect(reply).not.toHaveProperty('proposedEdits');
    expect(anthropicBodies).toHaveLength(2);
    const [run, suspect] = anthropicBodies[1].messages.at(-1)!.content;
    expect(run).toEqual({ type: 'tool_result', tool_use_id: 'toolu_run', content: "Not applied: the edit did not pass the form's checks, so nothing was pre-filled or saved." });
    expect(suspect.tool_use_id).toBe('toolu_v');
    for (const leak of PLAN_OUTPUT) expect(withoutIds(JSON.stringify(anthropicBodies[1].messages))).not.toContain(leak);
  });

  it('chat_timing, the console, Sentry and the chat_match_events row carry no stated value or plan output', async () => {
    await post({ message: question, localFirst: true, canApplyEdits: true, guestInputs: PROFILE });
    await Sentry.flush();
    const timing = JSON.parse(consoleCalls().match(/\{\\"evt\\":\\"chat_timing\\".*?\}(?=")/)![0].replace(/\\"/g, '"'));
    expect(timing.roadmapRun).toBe(true);
    // This turn sends Sentry nothing (S-16). withoutIds strips ids but not the SDK's timestamps, so a
    // captured event could hide a value or fake a leak: if one is ever expected here, blank its clock
    // and id fields by path first, as widget-src/src/lib/chat-edits-sentry-envelope.test.ts does.
    expect(envelopes).toHaveLength(0);
    for (const leak of [...TOOL_INPUT, ...PLAN_OUTPUT]) {
      expect(withoutIds(consoleCalls())).not.toContain(leak);
      expect(withoutIds(JSON.stringify(envelopes))).not.toContain(leak);
    }
    // The widget row keeps the question with its numbers masked (AC33, S2).
    const row = inserts.find((i) => i.table === 'chat_match_events')!.row;
    expect(row.message).toBe('analyse my data: LDL # mg/dL, weight # kg, HDL # mmol');
    for (const leak of [...TOOL_INPUT.filter((s) => /\d/.test(s)), ...PLAN_OUTPUT]) expect(withoutIds(JSON.stringify(row))).not.toContain(leak);
    expect(Object.keys(row).some((k) => /roadmap|tool/i.test(k))).toBe(false);
  });

  it('no turn writes the run_roadmap usage event', async () => {
    await post({ message: question, localFirst: true, canApplyEdits: true, guestInputs: PROFILE });
    expect(mocks.productEvents).toEqual([]);
  });

  it('a turn without a tool round records no event and logs roadmapRun: false', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      content: [{ type: 'text', text: 'An answer.' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await post({ message: 'hello', localFirst: true, canApplyEdits: true, guestInputs: PROFILE });
    expect(mocks.productEvents).toEqual([]);
    expect(consoleCalls()).toContain('\\"roadmapRun\\":false');
  });
});
