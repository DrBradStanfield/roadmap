import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// US-15 AC16/AC17: sendMessage asks for a stream, hands thinking and text
// deltas to onDelta, and resolves on the `done` line. A JSON answer (older
// server, a proxy that rewrote the type, an error status) takes today's path.
vi.mock('@sentry/react', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('./sentry', () => ({ Sentry: { captureException: vi.fn() } }));
const store = vi.hoisted(() => ({ recordExchange: vi.fn(async () => {}), eraseMarks: vi.fn(() => []) }));
vi.mock('./chat-history-access', () => ({ getChatHistory: () => Promise.resolve(store), askChatHistory: () => Promise.resolve({ store, askedMarks: [] }) }));
vi.mock('./build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));

import { sendMessage, type ChatDelta } from './chat-api';
import * as SentryReact from '@sentry/react';

const done = { type: 'done', success: true, conversationId: 'c1', messageId: null, content: 'Final answer', isFallback: false };

/** An NDJSON body cut into `size`-byte chunks, so lines and UTF-8 split across reads. */
function ndjson(lines: unknown[], size = 5, contentType = 'application/x-ndjson') {
  const bytes = new TextEncoder().encode(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  let offset = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    },
  }), { status: 200, headers: { 'Content-Type': contentType } });
}

describe('chat-api streaming (US-15 AC16/AC17)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  const deltas = () => {
    const seen: ChatDelta[] = [];
    return { seen, onDelta: (d: ChatDelta) => { seen.push(d); } };
  };

  it('sends stream: true, forwards deltas in order, and resolves on done', async () => {
    fetchMock.mockResolvedValue(ndjson([
      { type: 'thinking', text: 'Weighing — the “ApoB” entry' },
      { type: 'text', text: 'Final ' },
      { type: 'text', text: 'answer' },
      done,
    ]));
    const { seen, onDelta } = deltas();
    const { result, error } = await sendMessage('q', null, null, [], onDelta);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).stream).toBe(true);
    expect(error).toBeNull();
    expect(seen).toEqual([
      { type: 'thinking', text: 'Weighing — the “ApoB” entry' },
      { type: 'text', text: 'Final ' },
      { type: 'text', text: 'answer' },
    ]);
    expect(result).toEqual({ conversationId: 'c1', messageId: expect.stringMatching(/^a-/), content: 'Final answer', sessionToken: undefined, isGuest: undefined }); // no replyId passed: the default name (US-15 AC89)
    // The cloud history gets the final answer only, never the thinking.
    await Promise.resolve();
    await Promise.resolve();
    expect(store.recordExchange).toHaveBeenCalledWith(expect.objectContaining({ assistantText: 'Final answer' }));
    expect(JSON.stringify(store.recordExchange.mock.calls)).not.toContain('Weighing');
  });

  // US-15 AC20: progress lines reach onDelta; malformed ones are coerced, never trusted.
  it('forwards status and sources lines, and a status-first stream still streams', async () => {
    fetchMock.mockResolvedValue(ndjson([
      { type: 'status', text: 'Reading your question' },
      { type: 'status', text: 'Finding relevant articles' },
      { type: 'sources', titles: ['ApoB explained', 7, 'Statins'] },
      { type: 'sources', titles: 'not a list' },
      { type: 'status', text: 'Writing the answer' },
      { type: 'text', text: 'Final answer' },
      done,
    ], 5, 'text/plain'));
    const { seen, onDelta } = deltas();
    const { result } = await sendMessage('q', null, null, [], onDelta);
    expect(seen).toEqual([
      { type: 'status', text: 'Reading your question' },
      { type: 'status', text: 'Finding relevant articles' },
      { type: 'sources', titles: ['ApoB explained', 'Statins'] },
      { type: 'sources', titles: [] },
      { type: 'status', text: 'Writing the answer' },
      { type: 'text', text: 'Final answer' },
    ]);
    expect(result?.content).toBe('Final answer');
    await Promise.resolve();
    await Promise.resolve();
    expect(JSON.stringify(store.recordExchange.mock.calls)).not.toContain('ApoB explained');
  });

  // US-15 AC38: a run_roadmap round's preamble, status line and answer reach onDelta
  // in order (the hook clears the preamble on the status); an unknown event or
  // field, as a later server might send, is dropped.
  it('forwards a round in order and drops unknown events and fields', async () => {
    fetchMock.mockResolvedValue(ndjson([
      { type: 'text', text: 'Let me run those numbers. ' },
      { type: 'status', text: 'Running your numbers through the roadmap', reset: true },
      { type: 'phase', name: 'tool' },
      { type: 'text', text: 'Final answer' },
      done,
    ]));
    const { seen, onDelta } = deltas();
    const { result } = await sendMessage('q', null, null, [], onDelta);
    expect(seen).toEqual([
      { type: 'text', text: 'Let me run those numbers. ' },
      { type: 'status', text: 'Running your numbers through the roadmap' },
      { type: 'text', text: 'Final answer' },
    ]);
    expect(result?.content).toBe('Final answer');
  });

  // US-15 AC19: only the widget's own chat, which applies edits, asks for the tools.
  it('sends canApplyEdits only when the caller applies edits', async () => {
    fetchMock.mockImplementation(async () => ndjson([done]));
    await sendMessage('q', null, null, [], () => {});
    await sendMessage('q', null, null, [], () => {}, true);
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body));
    expect(bodies[0]).not.toHaveProperty('canApplyEdits');
    expect(bodies[0]).not.toHaveProperty('canApplyProfileEdits');
    expect(bodies[1].canApplyEdits).toBe(true);
    // US-16 AC2: this build applies a profile edit, so it says so.
    expect(bodies[1].canApplyProfileEdits).toBe(true);
  });

  // US-16 AC2 (adversary R1): an edit of a kind this build does not know is dropped
  // here, so it never reaches the form as something else.
  it('keeps only the edit kinds this build applies', async () => {
    const field = { kind: 'field', field: 'ldlC', displayValue: 4.1, unitSystem: 'si', date: null };
    const profile = { kind: 'profile', sex: 'male', heightCm: 178 };
    fetchMock.mockResolvedValueOnce(ndjson([{ ...done, proposedEdits: [field, { kind: 'goal', target: 5 }, null, 'x', profile] }]));
    expect((await sendMessage('q', null, null, [], () => {}, true)).result?.proposedEdits).toEqual([field, profile]);
    fetchMock.mockResolvedValueOnce(ndjson([{ ...done, proposedEdits: [{ kind: 'goal' }] }]));
    expect((await sendMessage('r', null, null, [], () => {}, true)).result).not.toHaveProperty('proposedEdits');
  });

  // US-02 AC21: a blood pressure stated in the chat reaches the vitals cell rounded to the whole mmHg, halves up, so the
  // number the cell shows is the number its Save stores. Other values keep their decimals.
  it('US-02 AC21: a stated blood pressure arrives as a whole mmHg; an LDL keeps its decimals', async () => {
    const said = (field: string, displayValue: number) => ({ kind: 'field', field, displayValue, unitSystem: 'si', date: null });
    fetchMock.mockResolvedValueOnce(ndjson([{ ...done, proposedEdits: [said('systolicBp', 120.5), said('diastolicBp', 80.4), said('ldlC', 4.15)] }]));
    expect((await sendMessage('q', null, null, [], () => {}, true)).result?.proposedEdits).toEqual([said('systolicBp', 121), said('diastolicBp', 80), said('ldlC', 4.15)]);
  });

  // US-67 AC2: the web reads a reply's edits once, through health-core's readProposedEdits,
  // as the phone does. An unknown kind is left out; an entry of a known kind that is not its
  // shape refuses every edit of its part (medications, or values and profile), with the phone's words.
  it('US-67 AC2: a malformed entry refuses its whole part; the other part still applies', async () => {
    const field = { kind: 'field', field: 'ldlC', displayValue: 4.1, unitSystem: 'si', date: null };
    const med = { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 40, doseUnit: 'mg' };
    const badMed = { kind: 'medication', medicationKey: 'statin_escalation', drugName: 42, doseValue: null, doseUnit: null };
    const wrongTypedValue = { kind: 'field', field: 'ldlC', displayValue: '4.1', unitSystem: 'si', date: null };
    const unknown = { kind: 'goal', target: 5 };
    const medsWords = "The chat's medication change could not be read, so it was not saved.";
    const reviewWords = "The chat's suggested values could not be read, so none of them were saved.";
    const reply = async (proposedEdits: unknown[]) => {
      fetchMock.mockResolvedValueOnce(ndjson([{ ...done, proposedEdits }]));
      return (await sendMessage('q', null, null, [], () => {}, true)).result;
    };
    expect(await reply([med, badMed, field, unknown])).toMatchObject({ proposedEdits: [field], editRefusals: [{ part: 'medications', words: medsWords }] });
    expect(await reply([wrongTypedValue, field, med])).toMatchObject({ proposedEdits: [med], editRefusals: [{ part: 'review', words: reviewWords }] });
    const both = await reply([badMed, med, wrongTypedValue, field, unknown]);
    expect(both).not.toHaveProperty('proposedEdits');
    expect(both?.editRefusals).toEqual([{ part: 'medications', words: medsWords }, { part: 'review', words: reviewWords }]);
    // A readable reply is unchanged: no refusals.
    expect(await reply([field, med])).toMatchObject({ proposedEdits: [field, med] });
    expect(await reply([field, med])).not.toHaveProperty('editRefusals');
  });

  it('a refusal or fallback done line carries isFallback and replaces the streamed text', async () => {
    fetchMock.mockResolvedValue(ndjson([
      { type: 'text', text: 'Partial the model began' },
      { ...done, content: "I can't help with that request.", isRefusal: true, isFallback: true },
    ]));
    const { result } = await sendMessage('q', null, null, [], () => {});
    expect(result).toMatchObject({ content: "I can't help with that request.", isFallback: true });
    expect(result).not.toHaveProperty('discard');
  });

  it('an error done line is an error, as a JSON error is', async () => {
    fetchMock.mockResolvedValue(ndjson([{ type: 'text', text: 'x' }, { type: 'done', success: false, error: 'Failed to process message' }]));
    const { result, error } = await sendMessage('q', null, null, [], () => {});
    expect(result).toBeNull();
    expect(error).toEqual({ error: 'Failed to process message' });
  });

  // US-15 AC16: a cut-off stream is reported, never retried, even inside an
  // existing conversation — the server finishes and persists the turn after a
  // disconnect, so a retry would store it twice on the blog chat and embed.
  it('a stream that ends without done is a network error and is not retried', async () => {
    fetchMock.mockResolvedValue(ndjson([{ type: 'text', text: 'x' }]));
    const { result, error } = await sendMessage('q', 'c1', null, [], () => {});
    expect(result).toBeNull();
    expect(error).toEqual({ error: 'Your question may have been sent. Check History before you ask it again.' }); // US-15
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a corrupted line fails with a fixed message that never quotes the line', async () => {
    fetchMock.mockResolvedValue(new Response(
      '{"type":"text","text":"ok"}\n{"type":"text","text":"SECRET-HEALTH-VALUE\n',
      { status: 200, headers: { 'content-type': 'application/x-ndjson' } },
    ));
    const { result, error } = await sendMessage('q', null, null, [], () => {});
    expect(result).toBeNull();
    expect(error).toEqual({ error: 'Your question may have been sent. Check History before you ask it again.' }); // US-15
    const captured = vi.mocked(SentryReact.captureException).mock.calls.flat().map(String).join(' ');
    expect(captured).not.toContain('SECRET-HEALTH-VALUE');
    expect(captured).toContain('Chat stream line was not JSON');
  });

  // Adversary R4: a proxy can rewrite the type; the body decides (US-15 AC16).
  it('an NDJSON body served as text/plain still streams', async () => {
    fetchMock.mockResolvedValue(ndjson([{ type: 'text', text: 'Final answer' }, done], 5, 'text/plain; charset=utf-8'));
    const { seen, onDelta } = deltas();
    const { result } = await sendMessage('q', null, null, [], onDelta);
    expect(seen).toEqual([{ type: 'text', text: 'Final answer' }]);
    expect(result?.content).toBe('Final answer');
  });

  it('a 200 non-JSON body that is not NDJSON leaves the send uncertain, without a delta', async () => {
    fetchMock.mockResolvedValue(new Response('<html>edge page</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
    const onDelta = vi.fn();
    const { result, error } = await sendMessage('q', null, null, [], onDelta);
    expect(result).toBeNull();
    expect(error).toEqual({ error: 'Your question may have been sent. Check History before you ask it again.' });
    expect(onDelta).not.toHaveBeenCalled();
  });

  it('falls back to the JSON path when the server answers JSON', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, conversationId: 'c1', messageId: null, content: 'json answer' }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    const onDelta = vi.fn();
    const { result } = await sendMessage('q', null, null, [], onDelta);
    expect(result?.content).toBe('json answer');
    expect(onDelta).not.toHaveBeenCalled();
  });

  it('a JSON 429 is still the chat limit (US-15 AC45: shown as a sentence)', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, error: 'rate_limited' }), {
      status: 429, headers: { 'Content-Type': 'application/json' },
    }));
    expect((await sendMessage('q', null, null, [], () => {})).error).toEqual({ error: 'Chat limit reached. Please try again later.' });
  });
});
