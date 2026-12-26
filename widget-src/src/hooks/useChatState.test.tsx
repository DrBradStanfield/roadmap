// @vitest-environment jsdom
/**
 * US-15 AC16/AC17: while an answer streams, the sending instance holds the
 * live thinking summary and answer text; when it lands, the summary stays with
 * that answer for the session only, and nothing of it is synced or saved.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, type MouseEvent } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import type { ChatDelta, SendMessageResult, ChatError } from '../lib/chat-api';

const send = vi.hoisted(() => ({
  onDelta: undefined as undefined | ((d: ChatDelta) => void),
  resolve: undefined as undefined | ((r: { result: SendMessageResult | null; error: ChatError | null }) => void),
}));
vi.mock('../lib/chat-api', () => ({
  sendMessage: vi.fn((_m: string, _c: unknown, _g: unknown, _h: unknown, onDelta: (d: ChatDelta) => void) => {
    send.onDelta = onDelta;
    return new Promise((resolve) => { send.resolve = resolve; });
  }),
  listConversations: vi.fn(), loadConversation: vi.fn(), deleteConversation: vi.fn(),
}));
const postSync = vi.hoisted(() => vi.fn());
const postInputSync = vi.hoisted(() => vi.fn());
const sync = vi.hoisted(() => ({ hear: undefined as undefined | ((m: unknown) => void) }));
vi.mock('../lib/chat-sync', () => ({
  postSync, postInputSync, subscribeSync: (h: (m: unknown) => void) => { sync.hear = h; return () => {}; }, generateInstanceId: () => 'test',
}));
// The erase a question is asked under is the one the page shows as the chat mounts (chat-turn R6).
vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => 'erase-1' }));

import * as hookModule from './useChatState';
const { useChatState } = hookModule;

const THINKING = 'Checking the ApoB entry';
/** Lets a pending requestAnimationFrame (the stream's render) run. */
const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()));

async function startSend() {
  const hook = renderHook(() => useChatState({ isLoggedIn: false }));
  act(() => hook.result.current.actions.handleInputChange('What about ApoB?'));
  let sending!: Promise<void>;
  act(() => { sending = hook.result.current.actions.handleSend(); });
  return { hook, sending };
}

beforeEach(() => { postSync.mockClear(); });

describe('US-15 AC16/AC17 — streaming state in useChatState', () => {
  it('the canned thinking lines are gone', () => {
    expect(hookModule).not.toHaveProperty('THINKING_MESSAGES');
  });

  it('shows the thinking summary, then the answer, as deltas arrive', async () => {
    const { hook } = await startSend();
    expect(hook.result.current.state.isLoading).toBe(true);
    expect(hook.result.current.state.isLocalSender).toBe(true);
    act(() => { send.onDelta!({ type: 'thinking', text: 'Checking ' }); send.onDelta!({ type: 'thinking', text: 'the ApoB entry' }); });
    await waitFor(() => expect(hook.result.current.state.pending.thinking).toBe(THINKING));
    expect(hook.result.current.state.pending.text).toBe('');
    act(() => { send.onDelta!({ type: 'text', text: 'ApoB ' }); send.onDelta!({ type: 'text', text: 'counts' }); });
    await waitFor(() => expect(hook.result.current.state.pending.text).toBe('ApoB counts'));
  });

  it('on done: the final answer replaces the stream, the summary stays with it, and none of it is synced', async () => {
    const { hook, sending } = await startSend();
    act(() => { send.onDelta!({ type: 'thinking', text: THINKING }); send.onDelta!({ type: 'text', text: 'partial' }); });
    await act(async () => { send.resolve!({ result: { conversationId: 'c1', messageId: null, content: 'ApoB counts more.' }, error: null }); await sending; });
    const { state } = hook.result.current;
    expect(state.isLoading).toBe(false);
    expect(state.pending.thinking).toBe('');
    expect(state.pending.text).toBe('');
    const answer = state.messages.at(-1)!;
    expect(answer).toMatchObject({ role: 'assistant', content: 'ApoB counts more.' });
    expect(answer).not.toHaveProperty('thinking');
    expect(state.approachById[answer.id]).toEqual({ thinking: THINKING, sources: [] });
    expect(JSON.stringify(postSync.mock.calls)).not.toContain(THINKING);
  });

  it('a fallback or refusal answer keeps no summary', async () => {
    const { hook, sending } = await startSend();
    act(() => { send.onDelta!({ type: 'thinking', text: THINKING }); });
    await act(async () => {
      send.resolve!({ result: { conversationId: 'c1', messageId: null, content: "I can't help with that request.", isFallback: true }, error: null });
      await sending;
    });
    const { state } = hook.result.current;
    expect(state.messages.at(-1)!.content).toBe("I can't help with that request.");
    expect(state.approachById).toEqual({});
  });

  // US-15 AC20/AC21: progress before the answer, and the articles read.
  it('status and sources deltas show while pending, and the sources stay with the answer', async () => {
    const { hook, sending } = await startSend();
    act(() => { send.onDelta!({ type: 'status', text: 'Reading your question' }); });
    await waitFor(() => expect(hook.result.current.state.pending.status).toBe('Reading your question'));
    act(() => {
      send.onDelta!({ type: 'status', text: 'Finding relevant articles' });
      send.onDelta!({ type: 'sources', titles: ['ApoB explained', 'Statins'] });
      send.onDelta!({ type: 'status', text: 'Writing the answer' });
    });
    await waitFor(() => expect(hook.result.current.state.pending.status).toBe('Writing the answer'));
    expect(hook.result.current.state.pending.sources).toEqual(['ApoB explained', 'Statins']);
    await act(async () => { send.resolve!({ result: { conversationId: 'c1', messageId: null, content: 'ApoB counts more.' }, error: null }); await sending; });
    const { state } = hook.result.current;
    expect(state.pending.status).toBe('');
    expect(state.pending.sources).toEqual([]);
    const answer = state.messages.at(-1)!;
    expect(state.approachById[answer.id]).toEqual({ thinking: '', sources: ['ApoB explained', 'Statins'] });
    expect(answer).not.toHaveProperty('sources');
    expect(JSON.stringify(postSync.mock.calls)).not.toContain('ApoB explained');
  });

  it('a fallback keeps no sources either', async () => {
    const { hook, sending } = await startSend();
    act(() => { send.onDelta!({ type: 'sources', titles: ['ApoB explained'] }); });
    await act(async () => {
      send.resolve!({ result: { conversationId: 'c1', messageId: null, content: 'Sorry', isFallback: true }, error: null });
      await sending;
    });
    expect(hook.result.current.state.approachById).toEqual({});
  });

  it('an error clears the stream and restores the pre-send state', async () => {
    const { hook, sending } = await startSend();
    act(() => { send.onDelta!({ type: 'text', text: 'partial' }); });
    await act(async () => { send.resolve!({ result: null, error: { error: 'Network error' } }); await sending; });
    const { state } = hook.result.current;
    expect(state.pending.text).toBe('');
    expect(state.messages).toEqual([]);
    expect(state.error).toBe('Network error');
  });
});

// US-15 AC57: a send that fails takes the question off the thread, so it goes
// back in the box. Before, the box was cleared at send and never refilled, and
// the question was gone (@robertaustinbell's untangle audit, bug 8).
describe('US-15 AC57 — a failed send puts the question back in the box', () => {
  it('the question returns to an empty box', async () => {
    const { hook, sending } = await startSend();
    expect(hook.result.current.state.inputText).toBe('');
    await act(async () => { send.resolve!({ result: null, error: { error: 'Network error' } }); await sending; });
    expect(hook.result.current.state.inputText).toBe('What about ApoB?');
    expect(hook.result.current.state.error).toBe('Network error');
    // Other tabs mirror the box, so they get the question back too.
    expect(postInputSync).toHaveBeenLastCalledWith('test', { text: 'What about ApoB?', cut: false, erase: 'erase-1' });
  });

  it('text already in the box (mirrored from another tab) is kept', async () => {
    const { hook, sending } = await startSend();
    act(() => hook.result.current.actions.handleInputChange('And LDL?'));
    await act(async () => { send.resolve!({ result: null, error: { error: 'Network error' } }); await sending; });
    expect(hook.result.current.state.inputText).toBe('And LDL?');
  });

  it('a send that succeeds leaves the box empty', async () => {
    const { hook, sending } = await startSend();
    await act(async () => { send.resolve!({ result: { conversationId: 'c1', messageId: null, content: 'ApoB counts.' }, error: null }); await sending; });
    expect(hook.result.current.state.inputText).toBe('');
  });
});

// US-15 AC38: a run_roadmap round's first call often streams a preamble ("Let
// me run those numbers…") or a premature verdict. The status line between the
// calls clears it, so the answer fills an empty bubble and nothing flashes.
describe('US-15 AC38 — a status line clears the text streamed before it', () => {
  const ROUND = 'Running your numbers through the roadmap';
  const PREAMBLE = 'Let me run those numbers through your roadmap. ';

  it('a run_roadmap round clears the preamble, shows the status, then streams the answer alone', async () => {
    const { hook, sending } = await startSend();
    act(() => {
      send.onDelta!({ type: 'status', text: 'Writing the answer' });
      send.onDelta!({ type: 'text', text: PREAMBLE });
    });
    await waitFor(() => expect(hook.result.current.state.pending.text).toBe(PREAMBLE));
    act(() => { send.onDelta!({ type: 'status', text: ROUND }); });
    await waitFor(() => expect(hook.result.current.state.pending.status).toBe(ROUND));
    expect(hook.result.current.state.pending.text).toBe('');
    act(() => { send.onDelta!({ type: 'text', text: 'Your LDL is above target.' }); });
    await waitFor(() => expect(hook.result.current.state.pending.text).toBe('Your LDL is above target.'));
    await act(async () => { send.resolve!({ result: { conversationId: 'c1', messageId: null, content: 'Your LDL is above target.' }, error: null }); await sending; });
    expect(hook.result.current.state.messages.at(-1)!.content).toBe('Your LDL is above target.');
  });

  it('a turn with no tool streams as before: the text accumulates under the last status', async () => {
    const { hook } = await startSend();
    act(() => {
      send.onDelta!({ type: 'status', text: 'Reading your question' });
      send.onDelta!({ type: 'status', text: 'Writing the answer' });
      send.onDelta!({ type: 'text', text: 'ApoB ' });
      send.onDelta!({ type: 'text', text: 'counts' });
    });
    await waitFor(() => expect(hook.result.current.state.pending.text).toBe('ApoB counts'));
    expect(hook.result.current.state.pending.status).toBe('Writing the answer');
  });

  it('the thinking summary and the articles read survive the round', async () => {
    const { hook } = await startSend();
    act(() => {
      send.onDelta!({ type: 'sources', titles: ['LDL explained'] });
      send.onDelta!({ type: 'thinking', text: THINKING });
      send.onDelta!({ type: 'text', text: PREAMBLE });
      send.onDelta!({ type: 'status', text: ROUND });
    });
    await waitFor(() => expect(hook.result.current.state.pending.status).toBe(ROUND));
    expect(hook.result.current.state.pending).toMatchObject({ text: '', thinking: THINKING, sources: ['LDL explained'] });
  });

  it('a failed second call keeps today\'s fallback: the fallback line replaces the cleared stream', async () => {
    const { hook, sending } = await startSend();
    act(() => { send.onDelta!({ type: 'text', text: PREAMBLE }); send.onDelta!({ type: 'status', text: ROUND }); });
    await waitFor(() => expect(hook.result.current.state.pending.status).toBe(ROUND));
    await act(async () => {
      send.resolve!({ result: { conversationId: 'c1', messageId: null, content: 'Sorry, try again.', isFallback: true }, error: null });
      await sending;
    });
    const { state } = hook.result.current;
    expect(state.pending.text).toBe('');
    expect(state.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Sorry, try again.', isFallback: true });
    expect(state.approachById).toEqual({});
  });
});

describe('US-15 AC19 — only the chat that applies edits asks for the tools', () => {
  async function sendWith(onProposeEdit?: hookModule.ChatEditTarget) {
    const { sendMessage } = await import('../lib/chat-api');
    const hook = renderHook(() => useChatState({ isLoggedIn: false, onProposeEdit }));
    act(() => hook.result.current.actions.handleInputChange('LDL 3.8 today'));
    act(() => { void hook.result.current.actions.handleSend(); });
    return (sendMessage as unknown as { mock: { calls: unknown[][] } }).mock.calls.at(-1)![5];
  }

  it('with onProposeEdit (the widget\'s own chat): canApplyEdits is true', async () => {
    expect(await sendWith({ ask: () => '', take: () => {}, leave: () => {} })).toBe(true);
  });

  it('without it (the blog bubble, the chatbot embed): false', async () => {
    expect(await sendWith()).toBe(false);
  });
});

// US-67 AC2: a reply whose every edit was refused as unreadable still reaches the
// page, so the refusal shows; it carries no edits.
describe('US-67 AC2 — a reply carrying only refusals reaches take()', () => {
  it('take() gets no edits, the asked-under mark, stayed, and the refusals', async () => {
    const take = vi.fn();
    const hook = renderHook(() => useChatState({ isLoggedIn: false, onProposeEdit: { ask: () => 'erase-1', take, leave: () => {} } }));
    act(() => hook.result.current.actions.handleInputChange('I take atorvastatin 40'));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    const editRefusals = [{ part: 'medications' as const, words: "The chat's medication change could not be read, so it was not saved." }];
    await act(async () => {
      send.resolve!({ result: { conversationId: 'c1', messageId: null, content: 'Noted.', editRefusals }, error: null });
      await sending;
    });
    expect(take).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledWith([], 'erase-1', true, editRefusals);
  });
});

// US-15 AC26 (2026-10-04): a pasted lab report or prompt template is kept whole
// up to 8,000 characters; it was cut silently at 500.
describe('US-15 AC26 — the input holds 8,000 characters', () => {
  const pasted = (n: number) => 'x'.repeat(n);

  it('US-15 AC26: the cap is 8,000', () => {
    expect(hookModule.MAX_CHARS).toBe(8000);
  });

  it('US-15 AC26: a 3,000-character paste is not truncated', () => {
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange(pasted(3000)));
    expect(hook.result.current.state.inputText).toHaveLength(3000);
  });

  it('US-15 AC26: an 8,001-character paste keeps the first 8,000', () => {
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange(pasted(8001)));
    expect(hook.result.current.state.inputText).toHaveLength(8000);
  });

  it('US-15 AC26: an 8,000-character message is sent whole', async () => {
    const { sendMessage } = await import('../lib/chat-api');
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange(pasted(8000)));
    act(() => { void hook.result.current.actions.handleSend(); });
    expect((sendMessage as unknown as { mock: { calls: unknown[][] } }).mock.calls.at(-1)![0]).toBe(pasted(8000));
  });
});

describe('US-15 AC26 — a cut paste is announced', () => {
  const NOTICE = 'Your message was cut at 8,000 characters.';

  it('US-15 AC26: a paste over 8,000 shows the notice; the next normal edit clears it', () => {
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange('x'.repeat(8001)));
    expect(hook.result.current.state.error).toBe(NOTICE);
    act(() => hook.result.current.actions.handleInputChange('x'.repeat(7999)));
    expect(hook.result.current.state.error).toBeNull();
  });

  it('US-15 AC26: sending clears the notice', async () => {
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange('x'.repeat(9000)));
    act(() => { void hook.result.current.actions.handleSend(); });
    expect(hook.result.current.state.error).toBeNull();
  });

  it('US-15 AC26: a paste within the cap shows no notice', () => {
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange('x'.repeat(8000)));
    expect(hook.result.current.state.error).toBeNull();
  });

  it('US-15 AC26: an emoji straddling 7999/8000 is dropped, not split', () => {
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange('x'.repeat(7999) + '😀'));
    expect(hook.result.current.state.inputText).toBe('x'.repeat(7999));
  });
});

// US-15 AC6a: when the server answers in a different conversation than the one
// the message was sent in (chat-api restarted a thread it no longer
// recognizes), the hook follows it: the new thread is active and listed, and
// it shows that thread's exchange, not the old thread's turns. The old thread
// is no longer reachable, so it leaves the list (opening it would 404).
describe('US-15 AC6a — the reply came back in a new conversation', () => {
  it('US-15 AC6a: the new conversation becomes active, replaces the old one in the list and shows only its own turns', async () => {
    const old = { id: 'c1', title: 'Old thread', updatedAt: 'x', createdAt: 'x' };
    const oldTurn = { id: 'o1', role: 'user' as const, content: 'Earlier question', createdAt: 'x' };
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations: [old], messages: [oldTurn], activeConversationId: 'c1' },
    }));
    act(() => hook.result.current.actions.handleInputChange('What about ApoB?'));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    await act(async () => { send.resolve!({ result: { conversationId: 'c2', messageId: 'm2', content: 'ApoB counts.' }, error: null }); await sending; });
    const { state } = hook.result.current;
    expect(state.activeConversationId).toBe('c2');
    expect(state.conversations.map(c => c.id)).toEqual(['c2']);
    expect(state.conversations[0].title).toBe('What about ApoB?');
    expect(state.messages.map(m => m.content)).toEqual(['What about ApoB?', 'ApoB counts.']);
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'c2' });
  });

  it('US-15 AC26b: the new conversation\'s title in the list is never cut through an emoji', async () => {
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    act(() => hook.result.current.actions.handleInputChange(`${'q'.repeat(79)}\u{1F600} and more`));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    await act(async () => { send.resolve!({ result: { conversationId: 'c9', messageId: 'm9', content: 'ok' }, error: null }); await sending; });
    expect(hook.result.current.state.conversations[0].title).toBe('q'.repeat(79));
    expect(JSON.stringify(postSync.mock.calls.at(-1)![0].payload)).not.toMatch(/\\ud83d(?!\\ude00)/i);
  });

  it('US-15 AC6a: opening a thread the server no longer recognizes drops it from the list', async () => {
    const { loadConversation } = await import('../lib/chat-api');
    vi.mocked(loadConversation).mockResolvedValueOnce('gone');
    const gone = { id: 'c1', title: 'Old thread', updatedAt: 'x', createdAt: 'x' };
    const kept = { id: 'c3', title: 'Other', updatedAt: 'x', createdAt: 'x' };
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations: [gone, kept], messages: [], activeConversationId: null },
    }));
    await act(async () => { await hook.result.current.actions.selectConversation('c1'); });
    const { state } = hook.result.current;
    expect(state.conversations.map(c => c.id)).toEqual(['c3']);
    expect(state.activeConversationId).toBeNull();
    expect(state.messages).toEqual([]);
  });

  it('US-15 AC6a: a guest\'s latest thread that 404s on first load is dropped, not left open', async () => {
    const { listConversations, loadConversation } = await import('../lib/chat-api');
    vi.mocked(listConversations).mockResolvedValueOnce({ conversations: [{ id: 'c1', title: 'Old', updatedAt: 'x', createdAt: 'x' }] });
    vi.mocked(loadConversation).mockResolvedValueOnce('gone');
    const hook = renderHook(() => useChatState({ isLoggedIn: false }));
    await act(async () => { await hook.result.current.actions.loadConversationsIfNeeded(); });
    expect(hook.result.current.state.conversations).toEqual([]);
    expect(hook.result.current.state.activeConversationId).toBeNull();
  });
});

// US-15 AC7a: a reply belongs to the thread it was sent from. Opening another
// thread while the reply is in flight leaves that thread on screen, and the next
// question goes out with the open thread's own earlier turns.
describe('US-15 AC7a — opening another thread while a reply is in flight', () => {
  const turn = (id: string, role: 'user' | 'assistant', content: string) => ({ id, role, content, createdAt: 'x' });
  const threadA = [turn('a1', 'user', 'A question'), turn('a2', 'assistant', 'A answer')];
  const threadB = [turn('b1', 'user', 'B question'), turn('b2', 'assistant', 'B answer')];
  const conversations = [
    { id: 'A', title: 'Thread A', updatedAt: 'x', createdAt: 'x' },
    { id: 'B', title: 'Thread B', updatedAt: 'x', createdAt: 'x' },
  ];

  async function sendInAThenOpenB() {
    const api = await import('../lib/chat-api');
    vi.mocked(api.sendMessage).mockClear();
    vi.mocked(api.loadConversation).mockResolvedValueOnce(threadB);
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' },
    }));
    act(() => hook.result.current.actions.handleInputChange('A follow-up'));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    await act(async () => { await hook.result.current.actions.selectConversation('B'); });
    return { hook, sending, api };
  }

  it('US-15 AC7a: when the reply lands, thread B stays on screen with its own turns', async () => {
    const { hook, sending } = await sendInAThenOpenB();
    await act(async () => { send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null }); await sending; });
    const { state } = hook.result.current;
    expect(state.activeConversationId).toBe('B');
    expect(state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
    expect(state.isLoading).toBe(false);
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'B', isLoading: false });
  });

  it('US-15 AC7a: the next question in B is sent with B\'s turns', async () => {
    const { hook, sending, api } = await sendInAThenOpenB();
    await act(async () => { send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null }); await sending; });
    act(() => hook.result.current.actions.handleInputChange('B follow-up'));
    act(() => { void hook.result.current.actions.handleSend(); });
    const [message, conversationId, , history] = vi.mocked(api.sendMessage).mock.calls.at(-1)!;
    expect(message).toBe('B follow-up');
    expect(conversationId).toBe('B');
    expect((history as { content: string }[]).map(m => m.content)).toEqual(['B question', 'B answer']);
  });

  it('US-15 AC7a: a failed send in A leaves thread B on screen', async () => {
    const { hook, sending } = await sendInAThenOpenB();
    await act(async () => { send.resolve!({ result: null, error: { error: 'Try again.' } }); await sending; });
    const { state } = hook.result.current;
    expect(state.activeConversationId).toBe('B');
    expect(state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
    expect(state.isLoading).toBe(false);
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'B', isLoading: false });
  });

  it('US-15 AC7a with AC6a: a reply that restarted A in a new thread replaces A in the list and leaves thread B on screen', async () => {
    const { hook, sending } = await sendInAThenOpenB();
    await act(async () => { send.resolve!({ result: { conversationId: 'A2', messageId: 'm', content: 'Reply for A2' }, error: null }); await sending; });
    const { state } = hook.result.current;
    expect(state.activeConversationId).toBe('B');
    expect(state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
    expect(state.conversations.map(c => c.id)).toEqual(['A2', 'B']);
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'B', isLoading: false });
  });

  it('US-15 AC7a: a first question\'s reply joins the list but leaves thread B on screen', async () => {
    const api = await import('../lib/chat-api');
    vi.mocked(api.loadConversation).mockResolvedValueOnce(threadB);
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations, messages: [], activeConversationId: null },
    }));
    act(() => hook.result.current.actions.handleInputChange('New question'));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    await act(async () => { await hook.result.current.actions.selectConversation('B'); });
    await act(async () => { send.resolve!({ result: { conversationId: 'N', messageId: 'm', content: 'Reply for N' }, error: null }); await sending; });
    const { state } = hook.result.current;
    expect(state.activeConversationId).toBe('B');
    expect(state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
    expect(state.conversations.map(c => c.id)).toEqual(['N', 'A', 'B']);
  });

  it('US-15 AC7a: opening B then C, with B loading last, shows C', async () => {
    const api = await import('../lib/chat-api');
    let finishB!: (m: typeof threadB) => void;
    vi.mocked(api.loadConversation)
      .mockImplementationOnce(() => new Promise(r => { finishB = r; }))
      .mockResolvedValueOnce([turn('c1', 'user', 'C question')]);
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' },
    }));
    let openingB!: Promise<void>;
    act(() => { openingB = hook.result.current.actions.selectConversation('B'); });
    await act(async () => { await hook.result.current.actions.selectConversation('C'); });
    await act(async () => { finishB(threadB); await openingB; });
    const { state } = hook.result.current;
    expect(state.activeConversationId).toBe('C');
    expect(state.messages.map(m => m.content)).toEqual(['C question']);
  });

  // Review 2026-10-31 item 1: one stream for the whole chat drew A's reply under B.
  // Flipped in slice 2 (AC7a amended 2026-11-12): in the tab that asked, the dots show only under the chat that asked.
  it('US-15 AC7a: A\'s streaming reply does not show under B; B shows no dots, and Send stays locked', async () => {
    const { hook, api } = await sendInAThenOpenB();
    act(() => { send.onDelta!({ type: 'thinking', text: 'A thinking' }); send.onDelta!({ type: 'text', text: 'A streaming' }); });
    await act(nextFrame);
    const { state } = hook.result.current;
    expect(state.activeConversationId).toBe('B');
    expect(state.isLoading).toBe(true);
    expect(state.replying).toBe(false);
    expect(state.pending).toEqual({ thinking: '', text: '', status: '', sources: [] });
    expect(state.isLocalSender).toBe(false);
    // Back in A, the stream shows again.
    vi.mocked(api.loadConversation).mockResolvedValueOnce(threadA);
    await act(async () => { await hook.result.current.actions.selectConversation('A'); });
    expect(hook.result.current.state.pending).toMatchObject({ thinking: 'A thinking', text: 'A streaming' });
    expect(hook.result.current.state).toMatchObject({ isLocalSender: true, replying: true });
  });

  // Review 2026-10-31 item 3 pinned the drop of a left thread that 404ed. PR 1359 R2 flipped it: opening B
  // stops A's read (its timer and its fetch), so A's not-found never lands; A drops when it is next opened.
  it('US-15 AC7a with AC6a: A left for B before its read ends: its late not-found changes nothing, and B stays', async () => {
    const api = await import('../lib/chat-api');
    let finishA!: (m: 'gone') => void;
    vi.mocked(api.loadConversation)
      .mockImplementationOnce(() => new Promise(r => { finishA = r; }))
      .mockResolvedValueOnce(threadB);
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations, messages: [], activeConversationId: null },
    }));
    let openingA!: Promise<void>;
    act(() => { openingA = hook.result.current.actions.selectConversation('A'); });
    await act(async () => { await hook.result.current.actions.selectConversation('B'); });
    await act(async () => { finishA('gone'); await openingA; });
    const { state } = hook.result.current;
    expect(state.conversations.map(c => c.id)).toEqual(['A', 'B']);
    expect(state.activeConversationId).toBe('B');
    expect(state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
  });

  // Review 2026-10-31 item 2: a guest's automatic first load of the latest thread
  // set its turns even after the guest had opened another thread.
  describe('the guest\'s first load', () => {
    async function openBDuringFirstLoad() {
      const api = await import('../lib/chat-api');
      vi.mocked(api.sendMessage).mockClear();
      vi.mocked(api.listConversations).mockResolvedValueOnce({ conversations });
      let finishA!: (m: typeof threadA | 'gone') => void;
      vi.mocked(api.loadConversation)
        .mockImplementationOnce(() => new Promise(r => { finishA = r; }))
        .mockResolvedValueOnce(threadB);
      const hook = renderHook(() => useChatState({ isLoggedIn: false }));
      let firstLoad!: Promise<void>;
      act(() => { firstLoad = hook.result.current.actions.loadConversationsIfNeeded(); });
      await waitFor(() => expect(hook.result.current.state.activeConversationId).toBe('A'));
      await act(async () => { await hook.result.current.actions.selectConversation('B'); });
      return { hook, api, finishA, firstLoad };
    }

    it('US-15 AC7a: B opened before A\'s first load returns stays on screen, and the next question goes with B\'s turns', async () => {
      const { hook, api, finishA, firstLoad } = await openBDuringFirstLoad();
      await act(async () => { finishA(threadA); await firstLoad; });
      expect(hook.result.current.state.activeConversationId).toBe('B');
      expect(hook.result.current.state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
      act(() => hook.result.current.actions.handleInputChange('B follow-up'));
      act(() => { void hook.result.current.actions.handleSend(); });
      const [, conversationId, , history] = vi.mocked(api.sendMessage).mock.calls.at(-1)!;
      expect(conversationId).toBe('B');
      expect((history as { content: string }[]).map(m => m.content)).toEqual(['B question', 'B answer']);
    });

    it('US-15 AC7a with AC6a: A\'s first load stopped when B was opened: its late not-found changes nothing, and B stays (PR 1359 R2)', async () => {
      const { hook, finishA, firstLoad } = await openBDuringFirstLoad();
      await act(async () => { finishA('gone'); await firstLoad; });
      const { state } = hook.result.current;
      expect(state.conversations.map(c => c.id)).toEqual(['A', 'B']);
      expect(state.activeConversationId).toBe('B');
      expect(state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
    });
  });

  it('US-15 AC7a control: a reply to the open thread still lands in it', async () => {
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' },
    }));
    act(() => hook.result.current.actions.handleInputChange('A follow-up'));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    await act(async () => { send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null }); await sending; });
    expect(hook.result.current.state.activeConversationId).toBe('A');
    expect(hook.result.current.state.messages.map(m => m.content)).toEqual(['A question', 'A answer', 'A follow-up', 'Reply for A']);
  });

  // Review 2026-11-02 item 1: a load started before the reply landed replaced it.
  describe('a load that started before the reply landed', () => {
    it('US-15 AC7a: reopening A mid-send, with A\'s load returning after the reply, keeps the reply on screen', async () => {
      const { hook, sending, api } = await sendInAThenOpenB();
      let finishA!: (m: typeof threadA) => void;
      vi.mocked(api.loadConversation).mockImplementationOnce(() => new Promise(r => { finishA = r; }));
      let openingA!: Promise<void>;
      act(() => { openingA = hook.result.current.actions.selectConversation('A'); });
      await act(async () => { send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null }); await sending; });
      await act(async () => { finishA(threadA); await openingA; });
      const { state } = hook.result.current;
      expect(state.activeConversationId).toBe('A');
      expect(state.messages.map(m => m.content)).toEqual(['A question', 'A answer', 'A follow-up', 'Reply for A']);
      // The next question carries the reply too.
      act(() => hook.result.current.actions.handleInputChange('A again'));
      act(() => { void hook.result.current.actions.handleSend(); });
      const [, conversationId, , history] = vi.mocked(api.sendMessage).mock.calls.at(-1)!;
      expect(conversationId).toBe('A');
      expect((history as { content: string }[]).map(m => m.content)).toEqual(['A question', 'A answer', 'A follow-up', 'Reply for A']);
    });

    // Changed in slice 2 (PR 1349 Codex R2): a send while the guest's first load is still out was sent with
    // an empty history. Send now waits for the thread's turns, so the question goes with them.
    it('US-15 AC7a: a send while a guest\'s first load is out sends nothing; once A loads, it goes with A\'s turns', async () => {
      const api = await import('../lib/chat-api');
      vi.mocked(api.sendMessage).mockClear();
      vi.mocked(api.listConversations).mockResolvedValueOnce({ conversations });
      let finishA!: (m: typeof threadA) => void;
      vi.mocked(api.loadConversation).mockImplementationOnce(() => new Promise(r => { finishA = r; }));
      const hook = renderHook(() => useChatState({ isLoggedIn: false }));
      let firstLoad!: Promise<void>;
      act(() => { firstLoad = hook.result.current.actions.loadConversationsIfNeeded(); });
      await waitFor(() => expect(hook.result.current.state.activeConversationId).toBe('A'));
      expect(hook.result.current.state).toMatchObject({ isLoading: true, load: 'loading' });
      act(() => hook.result.current.actions.handleInputChange('A follow-up'));
      act(() => { void hook.result.current.actions.handleSend(); });
      expect(api.sendMessage).not.toHaveBeenCalled();
      await act(async () => { finishA(threadA); await firstLoad; });
      expect(hook.result.current.state).toMatchObject({ isLoading: false, load: 'none' });
      act(() => { void hook.result.current.actions.handleSend(); });
      const [, conversationId, , history] = vi.mocked(api.sendMessage).mock.calls.at(-1)!;
      expect(conversationId).toBe('A');
      expect((history as { content: string }[]).map(m => m.content)).toEqual(['A question', 'A answer']);
    });

    it('US-15 AC7a control: B\'s load returning after A\'s reply landed still shows B', async () => {
      const api = await import('../lib/chat-api');
      let finishB!: (m: typeof threadB) => void;
      vi.mocked(api.loadConversation).mockImplementationOnce(() => new Promise(r => { finishB = r; }));
      const hook = renderHook(() => useChatState({
        isLoggedIn: false,
        prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' },
      }));
      act(() => hook.result.current.actions.handleInputChange('A follow-up'));
      let sending!: Promise<void>;
      act(() => { sending = hook.result.current.actions.handleSend(); });
      let openingB!: Promise<void>;
      act(() => { openingB = hook.result.current.actions.selectConversation('B'); });
      await act(async () => { send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null }); await sending; });
      await act(async () => { finishB(threadB); await openingB; });
      expect(hook.result.current.state.activeConversationId).toBe('B');
      expect(hook.result.current.state.messages.map(m => m.content)).toEqual(['B question', 'B answer']);
    });
  });

  // Review 2026-11-02 item 2: the end of a send rebuilt the list from its start snapshot.
  describe('a thread dropped while the reply was in flight', () => {
    const lastPayload = () => postSync.mock.calls.at(-1)![0].payload;

    it('US-15 AC7a with AC6a: a first question\'s reply does not bring back a thread dropped meanwhile', async () => {
      const api = await import('../lib/chat-api');
      vi.mocked(api.loadConversation).mockResolvedValueOnce('gone'); // B is not found
      const hook = renderHook(() => useChatState({
        isLoggedIn: false,
        prefetchedData: { conversations, messages: [], activeConversationId: null },
      }));
      act(() => hook.result.current.actions.handleInputChange('New question'));
      let sending!: Promise<void>;
      act(() => { sending = hook.result.current.actions.handleSend(); });
      await act(async () => { await hook.result.current.actions.selectConversation('B'); });
      expect(hook.result.current.state.conversations.map(c => c.id)).toEqual(['A']);
      await act(async () => { send.resolve!({ result: { conversationId: 'N', messageId: 'm', content: 'Reply for N' }, error: null }); await sending; });
      expect(hook.result.current.state.conversations.map(c => c.id)).toEqual(['N', 'A']);
      expect(lastPayload().conversations.map((c: { id: string }) => c.id)).toEqual(['N', 'A']);
    });

    async function sendInAThenDeleteB() {
      const api = await import('../lib/chat-api');
      vi.mocked(api.deleteConversation).mockResolvedValueOnce('deleted');
      const hook = renderHook(() => useChatState({
        isLoggedIn: false,
        prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' },
      }));
      act(() => hook.result.current.actions.handleInputChange('A follow-up'));
      let sending!: Promise<void>;
      act(() => { sending = hook.result.current.actions.handleSend(); });
      const click = { stopPropagation: () => {} } as unknown as MouseEvent;
      await act(async () => { await hook.result.current.actions.handleDelete('B', click); });
      expect(hook.result.current.state.conversations.map(c => c.id)).toEqual(['A']);
      return { hook, sending };
    }

    it('US-15 AC7a: a reply does not tell other tabs about a thread deleted meanwhile', async () => {
      const { hook, sending } = await sendInAThenDeleteB();
      await act(async () => { send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null }); await sending; });
      expect(hook.result.current.state.conversations.map(c => c.id)).toEqual(['A']);
      expect(lastPayload()).toMatchObject({ activeConversationId: 'A', isLoading: false });
      expect(lastPayload().conversations.map((c: { id: string }) => c.id)).toEqual(['A']);
    });

    it('US-15 AC7a: a failed send does not tell other tabs about a thread deleted meanwhile', async () => {
      const { hook, sending } = await sendInAThenDeleteB();
      await act(async () => { send.resolve!({ result: null, error: { error: 'Try again.' } }); await sending; });
      expect(hook.result.current.state.conversations.map(c => c.id)).toEqual(['A']);
      expect(lastPayload()).toMatchObject({ isLoading: false, error: 'Try again.' });
      expect(lastPayload().conversations.map((c: { id: string }) => c.id)).toEqual(['A']);
    });
  });

  // Review 2026-11-02 item 3: opening a thread mid-send told other tabs the send was over.
  it('US-15 AC7a: opening B while A\'s reply is in flight tells other tabs it is still in flight', async () => {
    const { hook, sending, api } = await sendInAThenOpenB();
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'B', isLoading: true });
    await act(async () => { send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null }); await sending; });
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'B', isLoading: false });
    // With no reply in flight, opening a thread says so.
    vi.mocked(api.loadConversation).mockResolvedValueOnce(threadA);
    await act(async () => { await hook.result.current.actions.selectConversation('A'); });
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'A', isLoading: false });
  });

  // Review 2026-11-02 delta: B's load landing after the reply ended, before React
  // re-rendered, broadcast the stale `isLoading: true` after the reply-end message.
  it('US-15 AC7a: a thread load landing just after the reply ended tells other tabs the reply is over', async () => {
    const api = await import('../lib/chat-api');
    let finishB!: (m: typeof threadB) => void;
    vi.mocked(api.loadConversation).mockImplementationOnce(() => new Promise(r => { finishB = r; }));
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' },
    }));
    act(() => hook.result.current.actions.handleInputChange('A follow-up'));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    let openingB!: Promise<void>;
    act(() => { openingB = hook.result.current.actions.selectConversation('B'); });
    await act(async () => {
      send.resolve!({ result: { conversationId: 'A', messageId: 'm', content: 'Reply for A' }, error: null });
      await sending;
      finishB(threadB);
      await openingB;
    });
    expect(hook.result.current.state.isLoading).toBe(false);
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'B', isLoading: false });
  });

  it('US-15 AC7a: a thread load landing just after a failed send tells other tabs the send is over', async () => {
    const api = await import('../lib/chat-api');
    let finishB!: (m: typeof threadB) => void;
    vi.mocked(api.loadConversation).mockImplementationOnce(() => new Promise(r => { finishB = r; }));
    const hook = renderHook(() => useChatState({
      isLoggedIn: false,
      prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' },
    }));
    act(() => hook.result.current.actions.handleInputChange('A follow-up'));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    let openingB!: Promise<void>;
    act(() => { openingB = hook.result.current.actions.selectConversation('B'); });
    await act(async () => {
      send.resolve!({ result: null, error: { error: 'Try again.' } });
      await sending;
      finishB(threadB);
      await openingB;
    });
    expect(hook.result.current.state.isLoading).toBe(false);
    expect(postSync.mock.calls.at(-1)![0].payload).toMatchObject({ activeConversationId: 'B', isLoading: false });
  });
});

// US-67 AC2 (Fable 2026-11-12): a reply belongs to the chat's local identity. A new
// chat's identity hands over to its thread's when the first reply lands; a thread
// deleted or dropped while its reply is in flight takes that reply with it.
describe('US-67 AC2 — the chat identity a reply belongs to', () => {
  const ldl = { kind: 'field' as const, field: 'ldlC' as const, displayValue: 3.2, unitSystem: 'si' as const, date: null };
  const target = () => ({ ask: () => 'erase-1', take: vi.fn(), leave: () => {} });
  const click = { stopPropagation: () => {} } as unknown as MouseEvent;
  const texts = (hook: { result: { current: ReturnType<typeof useChatState> } }) => hook.result.current.state.messages.map(m => m.content);

  /** Sends `text`; the send's promise is held in an object, so awaiting this does not wait for the reply. */
  function sendFrom(hook: { result: { current: ReturnType<typeof useChatState> } }, text: string) {
    act(() => hook.result.current.actions.handleInputChange(text));
    let sending!: Promise<void>;
    act(() => { sending = hook.result.current.actions.handleSend(); });
    return { sending };
  }

  it('a new chat\'s first reply streams and lands in it, edits included; a second send there after the hand-over is not orphaned', async () => {
    const api = await import('../lib/chat-api');
    const onProposeEdit = target();
    const hook = renderHook(() => useChatState({ isLoggedIn: false, onProposeEdit, prefetchedData: { conversations: [], messages: [], activeConversationId: null } }));
    const { sending: first } = sendFrom(hook, 'Q1');
    act(() => { send.onDelta!({ type: 'text', text: 'Part' }); });
    await waitFor(() => expect(hook.result.current.state.pending.text).toBe('Part'));
    expect(hook.result.current.state.isLocalSender).toBe(true);
    await act(async () => { send.resolve!({ result: { conversationId: 'N', messageId: 'm1', content: 'R1', proposedEdits: [ldl] }, error: null }); await first; });
    expect(hook.result.current.state.activeConversationId).toBe('N');
    expect(texts(hook)).toEqual(['Q1', 'R1']);
    expect(onProposeEdit.take).toHaveBeenLastCalledWith([ldl], 'erase-1', true, []);

    const { sending: second } = sendFrom(hook, 'Q2');
    expect(vi.mocked(api.sendMessage).mock.calls.at(-1)![1]).toBe('N');
    act(() => { send.onDelta!({ type: 'text', text: 'More' }); });
    await waitFor(() => expect(hook.result.current.state.pending.text).toBe('More'));
    expect(hook.result.current.state.isLocalSender).toBe(true);
    await act(async () => { send.resolve!({ result: { conversationId: 'N', messageId: 'm2', content: 'R2', proposedEdits: [ldl] }, error: null }); await second; });
    expect(texts(hook)).toEqual(['Q1', 'R1', 'Q2', 'R2']);
    expect(onProposeEdit.take).toHaveBeenCalledTimes(2);
    expect(onProposeEdit.take).toHaveBeenLastCalledWith([ldl], 'erase-1', true, []);
  });

  const refusals = [{ part: 'review' as const, words: "The chat's suggested values could not be read, so none of them were saved." }];
  const lateReply = { conversationId: 'A', messageId: 'm', content: 'Reply for A', proposedEdits: [ldl], editRefusals: refusals };

  it('the sending thread deleted while its reply is in flight: the late reply shows nowhere, and the page hears it is not the chat shown', async () => {
    const api = await import('../lib/chat-api');
    vi.mocked(api.deleteConversation).mockResolvedValueOnce('deleted');
    const onProposeEdit = target();
    const hook = renderHook(() => useChatState({ isLoggedIn: false, onProposeEdit, prefetchedData: { conversations: [{ id: 'A', title: 'A', updatedAt: 'x', createdAt: 'x' }], messages: [], activeConversationId: 'A' } }));
    const { sending } = sendFrom(hook, 'A follow-up');
    await act(async () => { await hook.result.current.actions.handleDelete('A', click); });
    act(() => { send.onDelta!({ type: 'text', text: 'Late words' }); });
    expect(hook.result.current.state.isLocalSender).toBe(false);
    await act(async () => { send.resolve!({ result: lateReply, error: null }); await sending; });
    expect(hook.result.current.state.activeConversationId).toBeNull();
    expect(texts(hook)).toEqual([]);
    // The page is told the reply's chat is not the one shown, so ChatEdits applies and shows none of it (replyStanding).
    expect(onProposeEdit.take).toHaveBeenCalledWith([ldl], 'erase-1', false, refusals);
  });

  it('the sending thread dropped (the server no longer knows it) while its reply is in flight: the late reply shows nowhere, and the page hears it is not the chat shown', async () => {
    const api = await import('../lib/chat-api');
    vi.mocked(api.loadConversation).mockResolvedValueOnce('gone');
    const onProposeEdit = target();
    const hook = renderHook(() => useChatState({ isLoggedIn: false, onProposeEdit, prefetchedData: { conversations: [{ id: 'A', title: 'A', updatedAt: 'x', createdAt: 'x' }], messages: [], activeConversationId: 'A' } }));
    const { sending } = sendFrom(hook, 'A follow-up');
    await act(async () => { await hook.result.current.actions.selectConversation('A'); });
    expect(hook.result.current.state.activeConversationId).toBeNull();
    await act(async () => { send.resolve!({ result: lateReply, error: null }); await sending; });
    expect(texts(hook)).toEqual([]);
    // The page is told the reply's chat is not the one shown, so ChatEdits applies and shows none of it (replyStanding).
    expect(onProposeEdit.take).toHaveBeenCalledWith([ldl], 'erase-1', false, refusals);
  });

  // Codex R1 (high), 2026-11-12: the switch reached the ref a landing reply reads only
  // after the next render, so a reply resolving before it read the old chat as shown.
  it.each([
    ['New chat', (hook: { result: { current: ReturnType<typeof useChatState> } }) => hook.result.current.actions.startNewChat()],
    ['another tab\'s New chat', () => sync.hear!({ instanceId: 'other-tab', type: 'thread-new', payload: {}, ts: 0 })],
  ])('%s, then the reply resolves with no render between: nothing lands in the new chat', async (_name, switchChat) => {
    const onProposeEdit = target();
    const hook = renderHook(() => useChatState({ isLoggedIn: false, onProposeEdit, prefetchedData: { conversations: [], messages: [], activeConversationId: null } }));
    const { sending } = sendFrom(hook, 'Q1');
    await act(async () => {
      switchChat(hook);
      send.resolve!({ result: { conversationId: 'N', messageId: 'm', content: 'R1', proposedEdits: [ldl], editRefusals: refusals }, error: null });
      await sending;
    });
    expect(hook.result.current.state.activeConversationId).toBeNull();
    expect(texts(hook)).toEqual([]);
    expect(onProposeEdit.take).toHaveBeenCalledWith([ldl], 'erase-1', false, refusals);
  });
});
