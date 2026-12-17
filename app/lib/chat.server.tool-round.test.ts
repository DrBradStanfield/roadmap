/**
 * The form tools' round in getChatCompletion. The chat never runs the plan
 * (US-15 AC110): run_roadmap is never offered, and a call the model sends
 * anyway runs nothing. A value that looks like the wrong unit (US-67 AC2) or a
 * medication answer its question does not offer (US-16 AC3) gets one round: the
 * first reply is replayed unmodified, the second call is the answer, and a
 * failed second call is the ordinary api-error fallback.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./cron-helpers.server', () => ({ sleep: vi.fn().mockResolvedValue(undefined) }));

process.env.ANTHROPIC_API_KEY = 'sk-test-dummy';

import { getChatCompletion, FALLBACK_RESPONSE } from './chat.server';
import { UNIT_SUSPECT } from '../../packages/health-core/src/run-roadmap';
import { numberPaths } from '../../packages/health-core/src/number-leak.test-helpers';

const REAL_FETCH = global.fetch;
afterEach(() => { global.fetch = REAL_FETCH; vi.clearAllMocks(); });

const STATED = { values: [{ field: 'ldlC', value: 4.1, unit: 'mmol/L' }, { field: 'hba1c', value: 41, unit: 'mmol/mol' }], sex: 'female' };
const THINKING = { type: 'thinking', thinking: 'They gave values.', signature: 'EqQBCkgIARABGAIiQ...sig' };
const RUN = { type: 'tool_use', id: 'toolu_run', name: 'run_roadmap', input: STATED };
// LDL 3.4 mg/dL reads as a unit swap (US-67 AC2): the round asks, and it is never proposed.
const SUSPECT = { type: 'tool_use', id: 'toolu_suspect', name: 'propose_field_edit', input: { field: 'ldlC', value: 3.4, unit: 'mg/dL' } };
const FIELD = { type: 'tool_use', id: 'toolu_field', name: 'propose_field_edit', input: { field: 'ldlC', value: 4.1, unit: 'mmol/L' } };
const ANSWER = 'Is that 3.4 mmol/L or mg/dL?';

const json = (stop_reason: string, content: unknown[], usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 }) =>
  ({ ok: true, status: 200, json: async () => ({ content, stop_reason, stop_details: null, usage }) }) as unknown as Response;

function replies(...responses: Array<Response | Error>) {
  const fetchMock = vi.fn();
  for (const r of responses) {
    if (r instanceof Error) fetchMock.mockRejectedValueOnce(r);
    else fetchMock.mockResolvedValueOnce(r);
  }
  global.fetch = fetchMock as unknown as typeof fetch;
  return { fetchMock, bodies: () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body)) };
}

const user = [{ role: 'user' as const, content: 'my LDL is 3.4 mg/dL, and a new one is 4.1 mmol/L' }];

describe('the form tools\' round (JSON path)', () => {
  // The transport throws on an empty end_turn (the fallback, as for every round); an empty max_tokens comes through.
  it('US-16 AC3: a refused medication answer with an empty second reply says it was not saved, never the fallback', async () => {
    const misfit = { type: 'tool_use', id: 'toolu_med', name: 'propose_medication_edit', input: { medicationKey: 'ezetimibe', drugName: 'atorvastatin' } };
    replies(json('tool_use', [misfit]), json('max_tokens', []));
    const result = await getChatCompletion([], user, true, undefined, { purpose: 'CHAT' });
    expect(result).toMatchObject({ isFallback: false, content: "One medication change was not saved, as its answer is not one of the listed answers. Tell me which one applies, or choose it yourself." });
    expect(result).not.toHaveProperty('proposedEdits');
  });

  it('US-67 AC2: two calls: the second replays the first reply, answers each tool_use, offers no tools, and is the answer', async () => {
    const { bodies } = replies(
      json('tool_use', [THINKING, { type: 'text', text: 'Noted.' }, SUSPECT, FIELD]),
      json('end_turn', [{ type: 'text', text: ANSWER }]),
    );
    const result = await getChatCompletion([], user, true, undefined, { purpose: 'CHAT' });
    const [first, second] = bodies();
    expect(bodies()).toHaveLength(2);
    expect(first).not.toHaveProperty('tool_choice');
    expect(second.tool_choice).toEqual({ type: 'none' });
    expect(second.tools).toEqual(first.tools);
    expect(second.system).toEqual(first.system);
    expect(second.messages[0]).toEqual(user[0]);
    expect(second.messages[1]).toEqual({ role: 'assistant', content: [THINKING, { type: 'text', text: 'Noted.' }, SUSPECT, FIELD] });
    expect(second.messages[2].content).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_suspect', content: UNIT_SUSPECT },
      { type: 'tool_result', tool_use_id: 'toolu_field', content: 'Pre-filled for the user to review and Save.' },
    ]);
    expect(result).toMatchObject({ content: ANSWER, isFallback: false, stopReason: 'end_turn', toolRound: true });
    expect(result.proposedEdits).toEqual([{ kind: 'field', field: 'ldlC', displayValue: 4.1, unitSystem: 'si', date: null }]);
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10, cacheCreationTokens: 0, cacheReadTokens: 200 });
  });

  // US-15 AC110: the tool is never offered, and a call the model sends anyway runs no plan.
  it('US-15 AC110: run_roadmap is never offered, and a call sent anyway is no round and runs nothing', async () => {
    const { bodies } = replies(json('end_turn', [{ type: 'text', text: 'An answer.' }, RUN]));
    const result = await getChatCompletion([], user, true, undefined, { purpose: 'CHAT', profileEdits: true });
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0].tools.map((t: { name: string }) => t.name)).toEqual(['propose_field_edit', 'propose_medication_edit', 'propose_profile_edit']);
    expect(result).toMatchObject({ content: 'An answer.', isFallback: false });
    expect(result).not.toHaveProperty('toolRound');
    expect(result).not.toHaveProperty('proposedEdits');
  });

  it('US-15 AC110: beside a suspect value, a run_roadmap call gets the form stub, never a plan', async () => {
    const { bodies } = replies(json('tool_use', [RUN, SUSPECT]), json('end_turn', [{ type: 'text', text: ANSWER }]));
    await getChatCompletion([], user, true, undefined, { purpose: 'CHAT' });
    const results = bodies()[1].messages[2].content;
    expect(results).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_run', content: "Not applied: the edit did not pass the form's checks, so nothing was pre-filled or saved." },
      { type: 'tool_result', tool_use_id: 'toolu_suspect', content: UNIT_SUSPECT },
    ]);
    expect(numberPaths(results, 4.1)).toEqual([]);
  });

  it('one round at most: a second reply that proposes again gets no third call', async () => {
    const { bodies } = replies(json('tool_use', [SUSPECT]), json('tool_use', [{ type: 'text', text: ANSWER }, SUSPECT]));
    const result = await getChatCompletion([], user, true, undefined, { purpose: 'CHAT' });
    expect(bodies()).toHaveLength(2);
    expect(result.content).toBe(ANSWER);
    expect(result).not.toHaveProperty('proposedEdits');
  });

  it('a failed second call is the api-error fallback, with no tool output and no edits', async () => {
    replies(json('tool_use', [SUSPECT, FIELD]), new TypeError('fetch failed'), new TypeError('fetch failed'));
    const result = await getChatCompletion([], user, true, undefined, { purpose: 'CHAT' });
    expect(result).toMatchObject({ content: FALLBACK_RESPONSE, isFallback: true, failureMode: 'api-error', errorKind: 'timeout' });
    expect(result).not.toHaveProperty('proposedEdits');
    expect(numberPaths(result, 4.1)).toEqual([]);
  });

  it('S4: a failed second call keeps the first call\'s usage and still marks the round', async () => {
    replies(json('tool_use', [SUSPECT, FIELD]), new TypeError('fetch failed'), new TypeError('fetch failed'));
    const result = await getChatCompletion([], user, true, undefined, { purpose: 'CHAT' });
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5, cacheCreationTokens: 0, cacheReadTokens: 100 });
    expect(result.toolRound).toBe(true);
  });

  it('a failed first call reports zero usage and no round, as before', async () => {
    replies(new TypeError('fetch failed'), new TypeError('fetch failed'));
    const result = await getChatCompletion([], user, true, undefined, { purpose: 'CHAT' });
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 });
    expect(result).not.toHaveProperty('toolRound');
  });

  it('no tools (Discord, YouTube, the bubble, the embed): a run_roadmap block is never run', async () => {
    const { bodies } = replies(json('tool_use', [{ type: 'text', text: 'An answer.' }, RUN]));
    const result = await getChatCompletion([], user, false, undefined, { purpose: 'CHAT' });
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).not.toHaveProperty('tools');
    expect(result).not.toHaveProperty('toolRound');
  });
});

describe('the form tools\' round (streamed)', () => {
  const sse = (events: unknown[]) => new Response(
    events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
    { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const start = { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } };
  const end = (stop_reason: string) => [{ type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 5 } }, { type: 'message_stop' }];

  it('streams the first text, then the answer, with no status line between; the signed thinking block is replayed whole', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(sse([start,
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Check it.' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-1' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_suspect', name: 'propose_field_edit', input: {} } },
        { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(SUSPECT.input) } },
        { type: 'content_block_stop', index: 1 },
        ...end('tool_use')]))
      .mockResolvedValueOnce(sse([start,
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ANSWER } },
        { type: 'content_block_stop', index: 0 },
        ...end('end_turn')]));
    global.fetch = fetchMock as unknown as typeof fetch;
    const onEvent = vi.fn();
    const result = await getChatCompletion([], user, true, onEvent, { purpose: 'CHAT' });

    expect(onEvent.mock.calls.map((c) => c[0])).toEqual([
      { type: 'thinking', text: 'Check it.' },
      { type: 'text', text: ANSWER },
    ]);
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(second.stream).toBe(true);
    expect(second.messages[1].content).toEqual([
      { type: 'thinking', thinking: 'Check it.', signature: 'sig-1' },
      { type: 'tool_use', id: 'toolu_suspect', name: 'propose_field_edit', input: SUSPECT.input },
    ]);
    expect(result).toMatchObject({ content: ANSWER, isFallback: false, toolRound: true });
    expect(result).not.toHaveProperty('proposedEdits');
  });
});

// US-59: on a surface with both the form tools and the subscription tool, a
// reply can propose a suspect value and a subscription change together. The
// subscription call gets its own tool_result (not the form stub), and the
// proposal in the first call survives the second.
describe('US-59: a tool round with the subscription tool', () => {
  const SUB = { type: 'tool_use', id: 'toolu_sub', name: 'propose_subscription_change', input: { subscription: 'S1', action: 'pause' } };
  const said = [{ role: 'user' as const, content: 'LDL 3.4 mg/dL, and pause my subscription' }];
  const opts = { purpose: 'CHAT' as const, subscriptionTool: true, profileEdits: true };

  it('offers the form tools and the subscription tool (never run_roadmap); the proposal from the first call becomes the result', async () => {
    const { bodies } = replies(
      json('tool_use', [SUSPECT, SUB]),
      json('end_turn', [{ type: 'text', text: 'Press Confirm below to pause it.' }]),
    );
    const result = await getChatCompletion([], said, true, undefined, opts);
    const [first, second] = bodies();
    expect(first.tools.map((t: { name: string }) => t.name)).toEqual(['propose_field_edit', 'propose_medication_edit', 'propose_profile_edit', 'propose_subscription_change']);
    const [suspectResult, subResult] = second.messages[2].content;
    expect(suspectResult).toEqual({ type: 'tool_result', tool_use_id: 'toolu_suspect', content: UNIT_SUSPECT });
    expect(subResult.tool_use_id).toBe('toolu_sub');
    expect(subResult.content).not.toMatch(/form's checks|Pre-filled/);
    expect(subResult.content).toMatch(/^Proposed: a card under your reply asks the customer to confirm/);
    expect(result).toMatchObject({ content: 'Press Confirm below to pause it.', toolRound: true });
    expect(result.subscriptionProposal).toEqual({ ref: 'S1', action: 'pause', reason: null });
  });

  it('only the call that becomes the card is "proposed": a second one, or an invalid one, is not', async () => {
    const BAD = { ...SUB, id: 'toolu_bad', input: { subscription: 'jane@example.com', action: 'cancel' } };
    const AGAIN = { ...SUB, id: 'toolu_again', input: { subscription: 'S2', action: 'skip' } };
    const { bodies } = replies(json('tool_use', [BAD, SUSPECT, SUB, AGAIN]), json('end_turn', [{ type: 'text', text: ANSWER }]));
    const result = await getChatCompletion([], said, true, undefined, opts);
    const byId = Object.fromEntries(bodies()[1].messages[2].content.map((r: { tool_use_id: string; content: string }) => [r.tool_use_id, r.content]));
    expect(byId.toolu_bad).toMatch(/^Not proposed/);
    expect(byId.toolu_sub).toMatch(/^Proposed/);
    expect(byId.toolu_again).toMatch(/^Not proposed/);
    expect(result.subscriptionProposal).toEqual({ ref: 'S1', action: 'pause', reason: null });
  });

  it('a failed second call is the fallback with no card, as it carries no form edits', async () => {
    replies(json('tool_use', [SUSPECT, SUB]), new TypeError('fetch failed'), new TypeError('fetch failed'));
    const result = await getChatCompletion([], said, true, undefined, opts);
    expect(result).toMatchObject({ content: FALLBACK_RESPONSE, isFallback: true, toolRound: true });
    expect(result).not.toHaveProperty('subscriptionProposal');
  });
});

// US-16 AC2 (adversary R1, 2026-10-20): a widget built before propose_profile_edit
// sends canApplyEdits and applies any edit that is not a field as a medication,
// writing a blank medication row with no click. Only a client that says it
// applies profile edits gets the tool or a profile edit back.
describe('US-16 AC2: the profile tool and its edits only for a client that applies them', () => {
  const PROFILE_CALL = { type: 'tool_use', id: 'toolu_profile', name: 'propose_profile_edit', input: { sex: 'male', height: { value: 178, unit: 'cm' } } };
  const said = [{ role: 'user' as const, content: "I'm a man, 178 cm" }];
  const names = (body: { tools: Array<{ name: string }> }) => body.tools.map((t) => t.name);

  it('without profileEdits: the old tool set, and a profile edit the model sends anyway is dropped', async () => {
    const { bodies } = replies(json('tool_use', [{ type: 'text', text: 'Noted.' }, PROFILE_CALL, FIELD]));
    const result = await getChatCompletion([], said, true, undefined, { purpose: 'CHAT' });
    expect(names(bodies()[0])).toEqual(['propose_field_edit', 'propose_medication_edit']);
    expect(result.proposedEdits).toEqual([{ kind: 'field', field: 'ldlC', displayValue: 4.1, unitSystem: 'si', date: null }]);
  });

  it('without profileEdits, a reply holding only a profile edit is not a tool-only ack', async () => {
    replies(json('tool_use', [PROFILE_CALL]));
    const result = await getChatCompletion([], said, true, undefined, { purpose: 'CHAT' });
    expect(result.proposedEdits).toBeUndefined();
    expect(result.isFallback).toBe(true);
  });

  it('with profileEdits: the tool is offered and the edit comes back', async () => {
    const { bodies } = replies(json('tool_use', [{ type: 'text', text: 'Please confirm.' }, PROFILE_CALL]));
    const result = await getChatCompletion([], said, true, undefined, { purpose: 'CHAT', profileEdits: true });
    expect(names(bodies()[0])).toEqual(['propose_field_edit', 'propose_medication_edit', 'propose_profile_edit']);
    expect(result.proposedEdits).toEqual([{ kind: 'profile', sex: 'male', heightCm: 178 }]);
  });
});
