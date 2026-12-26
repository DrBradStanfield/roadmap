// @vitest-environment jsdom
/**
 * US-15 AC97: the store-wide bubble and the embedded panel share one bundle, so on a page with
 * both, their two chats share one chat-sync module. A BroadcastChannel never delivers to its own
 * sender, so each chat must also hear the other through that module. Uses the REAL chat-sync
 * (Node's BroadcastChannel stands in for the browser's); the server is a fake.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import type React from 'react';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

const reply = vi.hoisted(() => ({ finish: undefined as undefined | ((v: unknown) => void) }));
vi.mock('../lib/chat-api', () => ({
  getChatGate: () => null,
  sendMessage: vi.fn(() => new Promise((r) => { reply.finish = r; })),
  listConversations: vi.fn(async () => ({ conversations: [] })),
  loadConversation: vi.fn(async () => []),
  deleteConversation: vi.fn(async () => 'deleted'),
}));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/observe-visibility', () => ({ observeVisibility: () => () => {} }));

import { useChatState } from './useChatState';

const conversations = [{ id: 'A', title: 'A', updatedAt: 'x', createdAt: 'x' }];
const threadA = [{ id: 'a1', role: 'user' as const, content: 'A question', createdAt: 'x' }];

/** The bubble's chat and the panel's chat, in one module scope as on a page with both blocks. */
function twoChats() {
  const open = () => useChatState({ isLoggedIn: false, prefetchedData: { conversations, messages: threadA, activeConversationId: 'A' } });
  return { bubble: renderHook(open), panel: renderHook(open) };
}

afterEach(() => {
  cleanup();
  window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false })); // closes the channel so the worker can exit
});

describe('US-15 AC97: two chats on one page, one chat-sync module', () => {
  it('text typed in one chat shows in the other', async () => {
    const { bubble, panel } = twoChats();
    act(() => bubble.result.current.actions.handleInputChange('hello'));
    await waitFor(() => expect(panel.result.current.state.inputText).toBe('hello'));
  });

  it('a question sent in one chat shows in the other as sending, then its reply', async () => {
    const { bubble, panel } = twoChats();
    act(() => bubble.result.current.actions.handleInputChange('Is my LDL high?'));
    act(() => { void bubble.result.current.actions.handleSend(); });
    await waitFor(() => expect(panel.result.current.state.isLoading).toBe(true));
    await waitFor(() => expect(panel.result.current.state.messages.map((m) => m.content)).toContain('Is my LDL high?'));
    await act(async () => { reply.finish!({ result: { conversationId: 'A', messageId: null, content: 'The reply' }, error: null }); });
    await waitFor(() => expect(panel.result.current.state.messages.map((m) => m.content)).toContain('The reply'));
    await waitFor(() => expect(panel.result.current.state.isLoading).toBe(false));
  });

  it('a new chat started in one chat starts one in the other', async () => {
    const { bubble, panel } = twoChats();
    expect(panel.result.current.state.activeConversationId).toBe('A');
    act(() => bubble.result.current.actions.startNewChat());
    await waitFor(() => expect(panel.result.current.state.activeConversationId).toBeNull());
  });

  it('a chat deleted in one chat leaves the other\'s list', async () => {
    const { bubble, panel } = twoChats();
    await act(async () => { await bubble.result.current.actions.handleDelete('A', { stopPropagation() {} } as React.MouseEvent); });
    await waitFor(() => expect(panel.result.current.state.conversations.map((c) => c.id)).not.toContain('A'));
  });
});

/** The constructor as Firefox runs it with the site's storage blocked (US-09 AC16a). */
class BlockedChannel { constructor() { throw new DOMException('The operation is insecure.', 'SecurityError'); } }

describe('US-09 AC16b: two chats on one page still mirror each other where the browser refuses a BroadcastChannel', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('text typed in one chat shows in the other', async () => {
    vi.stubGlobal('BroadcastChannel', BlockedChannel);
    const { bubble, panel } = twoChats();
    act(() => bubble.result.current.actions.handleInputChange('hello'));
    await waitFor(() => expect(panel.result.current.state.inputText).toBe('hello'));
  });

  it('a new chat started in one chat starts one in the other', async () => {
    vi.stubGlobal('BroadcastChannel', BlockedChannel);
    const { bubble, panel } = twoChats();
    expect(panel.result.current.state.activeConversationId).toBe('A');
    act(() => bubble.result.current.actions.startNewChat());
    await waitFor(() => expect(panel.result.current.state.activeConversationId).toBeNull());
  });
});
