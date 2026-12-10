/**
 * US-15 AC13/AC14 (chat audit 2026-09-29 F1, F2): the main answer runs on the
 * pinned CHAT_MODEL with its family's request shape, and a refusal is a third
 * outcome beside answer and fallback — a short line, never the partial text.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./cron-helpers.server', () => ({ sleep: vi.fn().mockResolvedValue(undefined) }));

process.env.ANTHROPIC_API_KEY = 'sk-test-dummy';

import * as Sentry from '@sentry/react-router';
import { getChatCompletion, reportChatFallback, FALLBACK_RESPONSE } from './chat.server';
import { REFUSAL_RESPONSES } from '../../packages/health-core/src/models';
import { UNIT_SUSPECT } from '../../packages/health-core/src/run-roadmap';

const REAL_FETCH = global.fetch;
const PARTIAL = 'Partial answer the model began before declining';

function respond(stop_reason: string, content: unknown[], stop_details: unknown = null) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true, status: 200,
    json: async () => ({ content, stop_reason, stop_details, usage: { input_tokens: 10, output_tokens: 5 } }),
  } as unknown as Response);
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const refusal = (category: string | null) => respond('refusal', [{ type: 'text', text: PARTIAL }], { type: 'refusal', category, explanation: 'x' });

afterEach(() => {
  global.fetch = REAL_FETCH;
  vi.clearAllMocks();
});

describe('US-15 AC13: the answer body comes from the model pin', () => {
  it('sends Sonnet 5.5 with adaptive thinking (summarized), effort medium, no sampling param', async () => {
    const fetchMock = respond('end_turn', [{ type: 'text', text: 'An answer.' }]);
    await getChatCompletion([], [{ role: 'user', content: 'hi' }], true, undefined, { purpose: 'CHAT' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.max_tokens).toBe(8192); // US-15 AC105
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body).not.toHaveProperty('temperature');
  });

  it('US-15 AC78: with no model given, the body and the result name CHAT_MODEL', async () => {
    const fetchMock = respond('end_turn', [{ type: 'text', text: 'An answer.' }]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'hi' }], false, undefined, { purpose: 'CHAT' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('claude-sonnet-5-5');
    expect(result.model).toBe('claude-sonnet-5-5');
  });

  it('US-15 AC78: opts.model sends that model with the same effort and cap, and the result names it', async () => {
    const fetchMock = respond('end_turn', [{ type: 'text', text: 'An answer.' }]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'hi' }], false, undefined, { purpose: 'YOUTUBE', model: 'claude-haiku-5-5' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBe(8192); // US-15 AC105
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body).not.toHaveProperty('temperature');
    expect(result).toMatchObject({ content: 'An answer.', isFallback: false, model: 'claude-haiku-5-5' });
  });

  it('US-15 AC78: a failed call still names the model it was sent to', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    const result = await getChatCompletion([], [{ role: 'user', content: 'hi' }], false, undefined, { purpose: 'YOUTUBE', model: 'claude-haiku-5-5' });
    expect(result).toMatchObject({ isFallback: true, failureMode: 'api-error', model: 'claude-haiku-5-5' });
  });
});

// US-15 AC19: the form tools go only to a client that applies them.
describe('US-15 AC19: tools only where a client can apply them', () => {
  it('canApplyEdits: true sends the form tools, and run_roadmap when the message has a digit (US-15 AC33)', async () => {
    const fetchMock = respond('end_turn', [{ type: 'text', text: 'An answer.' }]);
    // profileEdits: the widget that applies a profile edit (US-16 AC2); without it, no profile tool (run-roadmap test).
    await getChatCompletion([], [{ role: 'user', content: 'hi' }], true, undefined, { purpose: 'CHAT', profileEdits: true });
    await getChatCompletion([], [{ role: 'user', content: 'LDL 4.1 mmol/L, how is that?' }], true, undefined, { purpose: 'CHAT', profileEdits: true });
    const names = (i: number) => JSON.parse(fetchMock.mock.calls[i][1].body).tools.map((t: { name: string }) => t.name);
    expect(names(0)).toEqual(['propose_field_edit', 'propose_medication_edit', 'propose_profile_edit']);
    expect(names(1)).toEqual(['propose_field_edit', 'propose_medication_edit', 'propose_profile_edit', 'run_roadmap']);
  });

  it('canApplyEdits: false sends no tools', async () => {
    const fetchMock = respond('end_turn', [{ type: 'text', text: 'An answer.' }]);
    await getChatCompletion([], [{ role: 'user', content: 'hi' }], false, undefined, { purpose: 'CHAT' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('tools');
  });
});

// US-67 AC1/AC3: the iPhone app's turn gets the same tools in its own words, and a tool-only reply
// says the value is ready to save; the web's request is unchanged.
describe('US-67 AC3: the app\'s tools and tool-only line', () => {
  const ldl = { type: 'tool_use', id: 't1', name: 'propose_field_edit', input: { field: 'ldlC', value: 3.4, unit: 'mmol/L' } };

  it('US-67 AC3: app: true sends the app\'s tool words, and the tool-only line says ready to save', async () => {
    const fetchMock = respond('end_turn', [ldl]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'my LDL is 3.4 mmol/L' }], true, undefined, { purpose: 'CHAT', profileEdits: true, app: true });
    const tools = JSON.parse(fetchMock.mock.calls[0][1].body).tools;
    expect(tools.map((t: { name: string }) => t.name)).toEqual(['propose_field_edit', 'propose_medication_edit', 'propose_profile_edit', 'run_roadmap']);
    expect(tools[0].description).toMatch(/banner/);
    expect(result.content).toBe("I've put that ready to save — check it and press Save.");
    expect(result.proposedEdits).toEqual([{ kind: 'field', field: 'ldlC', displayValue: 3.4, unitSystem: 'si', date: null }]);
  });

  it('US-67 AC3: without app the web\'s words and line are unchanged', async () => {
    const fetchMock = respond('end_turn', [ldl]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'my LDL is 3.4 mmol/L' }], true, undefined, { purpose: 'CHAT', profileEdits: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).tools[0].description).toMatch(/^Pre-fill a value/);
    expect(result.content).toBe("I've pre-filled that in your form — review the highlighted value and press Save.");
  });
});

// US-67 AC2, US-16: a proposed value that reads as the wrong unit gets a second call to ask, on both chats.
describe('US-67 AC2: the server asks about a value that looks like the wrong unit', () => {
  const reply = (content: unknown[]) => ({ ok: true, status: 200, json: async () => ({ content, stop_reason: 'end_turn', stop_details: null, usage: { input_tokens: 10, output_tokens: 5 } }) });
  const suspect = { type: 'tool_use', id: 'v', name: 'propose_field_edit', input: { field: 'ldlC', value: 3.4, unit: 'mg/dL' } };

  it.each([{}, { app: true }])('US-67 AC2: LDL 3.4 mg/dL: the answer is the second call\'s, with no edit and no run_roadmap counts (%o)', async (flags) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply([suspect]))
      .mockResolvedValueOnce(reply([{ type: 'text', text: 'Did you mean 3.4 mmol/L?' }]));
    global.fetch = fetchMock as unknown as typeof fetch;
    const result = await getChatCompletion([], [{ role: 'user', content: 'my LDL is 3.4 mg/dL' }], true, undefined, { purpose: 'CHAT', profileEdits: true, ...flags });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(second.tool_choice).toEqual({ type: 'none' });
    expect(second.messages.at(-1).content).toEqual([{ type: 'tool_result', tool_use_id: 'v', content: UNIT_SUSPECT }]);
    expect(result.content).toBe('Did you mean 3.4 mmol/L?');
    expect(result).not.toHaveProperty('proposedEdits');
    expect(result).not.toHaveProperty('roadmapRun');
    expect(result.toolRound).toBe(true);
  });

  it('US-67 AC2: LDL 130 mg/dL goes through in one call', async () => {
    const fetchMock = respond('end_turn', [{ ...suspect, input: { field: 'ldlC', value: 130, unit: 'mg/dL' } }]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'my LDL is 130 mg/dL' }], true, undefined, { purpose: 'CHAT', profileEdits: true, app: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.proposedEdits).toEqual([{ kind: 'field', field: 'ldlC', displayValue: 130, unitSystem: 'conventional', date: null }]);
  });
});

describe('US-15 AC14: a refusal is its own outcome', () => {
  it.each([
    ['bio', REFUSAL_RESPONSES.clinical],
    ['general_harms', REFUSAL_RESPONSES.clinical],
    [null, REFUSAL_RESPONSES.clinical],
    ['reasoning_extraction', REFUSAL_RESPONSES.request],
    ['cyber', REFUSAL_RESPONSES.request],
    ['frontier_llm', REFUSAL_RESPONSES.request],
  ])('category %s gets its line; the partial text is discarded', async (category, line) => {
    refusal(category);
    const result = await getChatCompletion([], [{ role: 'user', content: 'q' }], true, undefined, { purpose: 'CHAT' });
    expect(result.isRefusal).toBe(true);
    expect(result.isFallback).toBe(false);
    expect(result.failureMode).toBe('refusal');
    expect(result.refusalCategory).toBe(category ?? 'other');
    expect(result.stopReason).toBe('refusal');
    expect(result.content).toBe(line);
    expect(result.content).not.toContain(PARTIAL);
    expect(result.proposedEdits).toBeUndefined();
  });

  it('the lines are fixed text', () => {
    expect(REFUSAL_RESPONSES.clinical).toBe("I can't help with that here. Please raise it with your doctor or pharmacist.");
    expect(REFUSAL_RESPONSES.request).toBe("I can't help with that request.");
    expect(FALLBACK_RESPONSE).toBe("Sorry — I'm having trouble responding right now. Please try again, or email brad@microvitamin.com if it keeps happening.");
  });

  it('a max_tokens stop keeps the answer, appends nothing, and logs only the stop reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respond('max_tokens', [{ type: 'text', text: 'An answer cut off mid' }]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'q' }], true, undefined, { purpose: 'CHAT' });
    expect(result.content).toBe('An answer cut off mid');
    expect(result.isFallback).toBe(false);
    expect(result.isRefusal).toBeUndefined();
    expect(result.stopReason).toBe('max_tokens');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toEqual({ evt: 'chat_truncated', stopReason: 'max_tokens' });
    warn.mockRestore();
  });

  it('Sentry gets a warning tagged with the stop reason and category only', async () => {
    refusal('bio');
    const completion = await getChatCompletion([], [{ role: 'user', content: 'q' }], true, undefined, { purpose: 'CHAT' });
    reportChatFallback({ completion, platform: 'shopify', latencyMs: 12, conversationId: null });
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
    const [message, ctx] = (Sentry.captureMessage as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(message).toBe('Chat: main-LLM refusal');
    expect(ctx.tags).toEqual({ feature: 'chat', subsystem: 'main-llm', platform: 'shopify', stopReason: 'refusal', refusalCategory: 'bio' });
    expect(JSON.stringify(ctx)).not.toContain(PARTIAL);
    expect(JSON.stringify(ctx)).not.toContain(REFUSAL_RESPONSES.clinical);
  });
});

// US-15 AC16: the web route passes onEvent and the answer streams; every
// outcome above stays the same, and the caller discards the streamed partial.
describe('US-15 AC16: getChatCompletion streams when given onEvent', () => {
  function streamed(events: unknown[]) {
    const text = events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    const fetchMock = vi.fn().mockResolvedValue(new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }
  const start = { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } };
  const textBlock = (text: string) => [
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
  ];
  const end = (stop_reason: string, stop_details: unknown = null) => [
    { type: 'message_delta', delta: { stop_reason, stop_details }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ];

  it('sends stream: true, forwards the deltas, and returns the answer', async () => {
    const fetchMock = streamed([start, ...textBlock('An answer.'), ...end('end_turn')]);
    const onEvent = vi.fn();
    const result = await getChatCompletion([], [{ role: 'user', content: 'q' }], true, onEvent, { purpose: 'CHAT' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).stream).toBe(true);
    expect(onEvent).toHaveBeenCalledWith({ type: 'text', text: 'An answer.' });
    expect(result).toMatchObject({ content: 'An answer.', isFallback: false, stopReason: 'end_turn' });
  });

  it('a refusal after text streamed is still the refusal line', async () => {
    streamed([start, ...textBlock(PARTIAL), ...end('refusal', { type: 'refusal', category: 'bio', explanation: 'x' })]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'q' }], true, vi.fn(), { purpose: 'CHAT' });
    expect(result).toMatchObject({ isRefusal: true, content: REFUSAL_RESPONSES.clinical, failureMode: 'refusal' });
  });

  it('a stream that breaks after text streamed is the api-error fallback', async () => {
    streamed([start, ...textBlock(PARTIAL)]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'q' }], true, vi.fn(), { purpose: 'CHAT' });
    expect(result).toMatchObject({ isFallback: true, failureMode: 'api-error', content: FALLBACK_RESPONSE });
  });

  it('thinking only, then max_tokens: the empty-response fallback, logged with its stop reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    streamed([start,
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Weighing it up' } },
      { type: 'content_block_stop', index: 0 },
      ...end('max_tokens')]);
    const result = await getChatCompletion([], [{ role: 'user', content: 'q' }], true, vi.fn(), { purpose: 'CHAT' });
    expect(result).toMatchObject({ isFallback: true, failureMode: 'empty-response', stopReason: 'max_tokens', content: FALLBACK_RESPONSE });
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ evt: 'chat_truncated', stopReason: 'max_tokens' }));
    warn.mockRestore();
  });

  it('without onEvent the request is not streamed', async () => {
    const fetchMock = respond('end_turn', [{ type: 'text', text: 'An answer.' }]);
    await getChatCompletion([], [{ role: 'user', content: 'q' }], true, undefined, { purpose: 'CHAT' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('stream');
  });
});
