// @vitest-environment jsdom
/**
 * US-15 AC89: a reply the chat-history file did not take says "This reply was not saved to your chat history."
 * under it, by the reply's one id: it stays when the thread is opened again from the working copy, and goes when a
 * later save lands. Synthetic chat; the transports are mocked at chat-api.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import type { SaveChange } from '@roadmap/health-core/chat-save';
import type { ChatConversation, ChatMessage, SendMessageResult } from '../lib/chat-api';

type Sent = { result: SendMessageResult; error: null; saved?: Promise<SaveChange[]> };
const sends = vi.hoisted(() => [] as Array<{ args: unknown[]; resolve: (r: Sent) => void }>);
vi.mock('../lib/chat-sync', () => ({
  generateInstanceId: () => 'tab', postInputSync: vi.fn(), postSync: vi.fn(), subscribeSync: () => () => {},
}));
vi.mock('../lib/chat-api', () => ({
  getChatGate: () => null,
  sendMessage: vi.fn((...args: unknown[]) => new Promise((resolve) => { sends.push({ args, resolve }); })),
  listConversations: vi.fn(), loadConversation: vi.fn(), deleteConversation: vi.fn(),
}));
vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => 'erase-1' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureMessage: vi.fn(), captureException: vi.fn() } }));
vi.mock('../lib/observe-visibility', () => ({ observeVisibility: (_el: Element, on: (v: boolean) => void) => { on(true); return () => {}; } }));
vi.mock('./ChatKeyGate', () => ({ ChatKeyGate: () => null }));

import { listConversations, loadConversation } from '../lib/chat-api';
import { ChatEmbed } from './ChatEmbed';
import { REPLY_NOT_SAVED } from '@roadmap/health-core/chat-turn';

const conversations: ChatConversation[] = [];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function ask(text: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
}
/** The id the screen gave the reply in flight, passed to the transport. */
const replyId = () => sends.at(-1)!.args[6] as string;
async function land(content: string, saved: Promise<SaveChange[]>, conversationId = 'N') {
  await act(async () => { sends.at(-1)!.resolve({ result: { conversationId, messageId: null, content }, error: null, saved }); });
  await settle();
}
/** The line under the bubble that shows `content`, or null. */
const lineUnder = (content: string): string | null => {
  const bubble = [...document.querySelectorAll('.chat-message--assistant')].find((b) => b.querySelector('.chat-message-content')?.textContent === content);
  if (!bubble) throw new Error(`no reply "${content}" on screen`);
  return bubble.querySelector('.chat-message-unsaved')?.textContent ?? null;
};
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  sends.length = 0;
  vi.mocked(listConversations).mockReset().mockResolvedValue({ conversations } as never);
  vi.mocked(loadConversation).mockReset();
});
afterEach(cleanup);

describe('US-15 AC89: the line under a reply the chat-history file did not take', () => {
  it('the words are the approved ones, exactly', () => {
    expect(REPLY_NOT_SAVED).toBe('This reply was not saved to your chat history.');
  });

  it('shows under the held reply only, as a status, and goes when a later save lands', async () => {
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('Q1');
    const first = replyId();
    expect(first).toEqual(expect.any(String));
    await land('Answer one', Promise.resolve([{ id: first, state: 'held' }]));
    expect(lineUnder('Answer one')).toBe(REPLY_NOT_SAVED);
    expect(screen.getByText(REPLY_NOT_SAVED).getAttribute('role')).toBe('status');

    await ask('Q2');
    const second = replyId();
    const later = deferred<SaveChange[]>();
    await land('Answer two', later.promise);
    expect(lineUnder('Answer one')).toBe(REPLY_NOT_SAVED);
    expect(lineUnder('Answer two')).toBeNull();

    await act(async () => { later.resolve([{ id: first, state: 'saved' }, { id: second, state: 'saved' }]); });
    await settle();
    expect(lineUnder('Answer one')).toBeNull();
    expect(lineUnder('Answer two')).toBeNull();
  });

  it('answers apply in the order they settle, even while a reply\'s list re-read is slow: no stale line under a saved reply', async () => {
    const slowList = deferred<unknown>();
    vi.mocked(listConversations).mockResolvedValueOnce(null as never).mockReturnValueOnce(slowList.promise as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('Q1');
    const first = replyId();
    const firstSave = deferred<SaveChange[]>();
    await land('Answer one', firstSave.promise); // the failed list is read again: that read hangs
    await ask('Q2');
    const second = replyId();
    await act(async () => { firstSave.resolve([{ id: first, state: 'held' }, { id: second, state: 'held' }]); });
    await land('Answer two', Promise.resolve([{ id: first, state: 'saved' }, { id: second, state: 'saved' }]));
    await act(async () => { slowList.resolve({ conversations: [] }); });
    await settle();
    expect(lineUnder('Answer one')).toBeNull();
    expect(lineUnder('Answer two')).toBeNull();
  });

  it('a lost reply (no history file opened) shows it too', async () => {
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('Q1');
    await land('Answer one', Promise.resolve([{ id: replyId(), state: 'lost' }]));
    expect(lineUnder('Answer one')).toBe(REPLY_NOT_SAVED);
  });

  it('stays when the thread is opened again from the working copy: the screen and the file name the reply alike', async () => {
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('Q1');
    const id = replyId();
    await land('Answer one', Promise.resolve([{ id, state: 'held' }]));
    const file: ChatMessage[] = [
      { id: 'u-1', role: 'user', content: 'Q1', createdAt: '2026-12-02T00:00:00.000Z' },
      { id, role: 'assistant', content: 'Answer one', createdAt: '2026-12-02T00:00:00.000Z' },
    ];
    vi.mocked(loadConversation).mockResolvedValue(file);
    fireEvent.click(screen.getByRole('button', { name: '+ New Chat' }));
    await settle();
    expect(document.querySelector('.chat-message-unsaved')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByText('Q1', { selector: '.chat-thread-title' })); });
    await settle();
    expect(loadConversation).toHaveBeenCalled();
    expect(lineUnder('Answer one')).toBe(REPLY_NOT_SAVED);
  });

  it('control: a saved reply, and a reply with no save to say (no history layer, an erase, a closed page), show nothing', async () => {
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('Q1');
    await land('Answer one', Promise.resolve([{ id: replyId(), state: 'saved' }]));
    await ask('Q2');
    await land('Answer two', Promise.resolve([]));
    await ask('Q3');
    await act(async () => { sends.at(-1)!.resolve({ result: { conversationId: 'N', messageId: null, content: 'Answer three' }, error: null }); });
    await settle();
    expect(document.querySelector('.chat-message-unsaved')).toBeNull();
  });
});
