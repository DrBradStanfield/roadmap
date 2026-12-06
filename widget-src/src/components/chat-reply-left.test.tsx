// @vitest-environment jsdom
/**
 * US-15 AC92: a reply with edits that lands after the person opened another conversation is saved marked 'left',
 * and its thread, opened again, says "Not saved: you opened another conversation before this reply arrived." under
 * it; a reply also not in the history file says both lines. Synthetic chat; the transports are mocked at chat-api.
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
import { ChatMessageBubble } from './ChatMessageBubble';
import { REPLY_LEFT_NOT_SAVED, REPLY_NOT_SAVED } from '@roadmap/health-core/chat-turn';

const conversations: ChatConversation[] = [];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const T = '2026-12-02T00:00:00.000Z';
const EDITS = [{ kind: 'field', field: 'weightKg', displayValue: 80, unitSystem: 'si', date: null }] as SendMessageResult['proposedEdits'];

async function ask(text: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
}
const replyId = () => sends.at(-1)!.args[6] as string;
/** What the transport asks the chat as the reply lands, before it saves it. */
const markReply = (result: SendMessageResult) => (sends.at(-1)!.args[7] as (r: SendMessageResult) => 'left' | undefined)(result);
/** The lines under the bubble that shows `content`. */
const linesUnder = (content: string): string[] => {
  const bubble = [...document.querySelectorAll('.chat-message--assistant')].find((b) => b.querySelector('.chat-message-content')?.textContent === content);
  if (!bubble) throw new Error(`no reply "${content}" on screen`);
  return [...bubble.querySelectorAll('.chat-message-unsaved')].map((p) => p.textContent ?? '');
};

beforeEach(() => {
  sends.length = 0;
  vi.mocked(listConversations).mockReset().mockResolvedValue({ conversations } as never);
  vi.mocked(loadConversation).mockReset();
});
afterEach(cleanup);

describe('US-15 AC92: the "Not saved" line under a reply that landed after its thread was left', () => {
  it('the chat marks a left reply with edits, and nothing else', async () => {
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('Q1');
    const result: SendMessageResult = { conversationId: 'N', messageId: null, content: 'Answer one', proposedEdits: EDITS };
    expect(markReply(result)).toBeUndefined(); // still in the thread that asked
    expect(markReply({ ...result, proposedEdits: undefined })).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: '+ New Chat' }));
    await settle();
    expect(markReply(result)).toBe('left');
    expect(markReply({ ...result, proposedEdits: undefined })).toBeUndefined(); // no edits: nothing was lost
  });

  it('the thread opened again shows the line as a status; a reply also not in the history file shows both lines', async () => {
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('Q1');
    const id = replyId();
    fireEvent.click(screen.getByRole('button', { name: '+ New Chat' }));
    await settle();
    await act(async () => { sends.at(-1)!.resolve({ result: { conversationId: 'N', messageId: null, content: 'Answer one', proposedEdits: EDITS }, error: null, saved: Promise.resolve([{ id, state: 'held' }]) }); });
    await settle();
    expect(document.querySelector('.chat-message-unsaved')).toBeNull(); // the reply is not on screen
    const file: ChatMessage[] = [
      { id: 'u-1', role: 'user', content: 'Q1', createdAt: T },
      { id, role: 'assistant', content: 'Answer one', createdAt: T, notSaved: 'left' },
      { id: 'u-2', role: 'user', content: 'Q0', createdAt: T },
      { id: 'a-2', role: 'assistant', content: 'Answer zero', createdAt: T, notSaved: 'left' },
    ];
    vi.mocked(loadConversation).mockResolvedValue(file);
    await act(async () => { fireEvent.click(screen.getByText('Q1', { selector: '.chat-thread-title' })); });
    await settle();
    expect(linesUnder('Answer one')).toEqual([REPLY_NOT_SAVED, REPLY_LEFT_NOT_SAVED]);
    expect(linesUnder('Answer zero')).toEqual([REPLY_LEFT_NOT_SAVED]);
    expect(screen.getAllByText(REPLY_LEFT_NOT_SAVED).every((p) => p.getAttribute('role') === 'status')).toBe(true);
  });

  it("control: only 'left' draws; a reply with no mark or a later build's word, and a question, show no line", () => {
    render(<>
      <ChatMessageBubble msg={{ id: 'a', role: 'assistant', content: 'Plain', createdAt: T }} />
      <ChatMessageBubble msg={{ id: 'b', role: 'assistant', content: 'Later', createdAt: T, notSaved: 'later-word' }} />
      <ChatMessageBubble msg={{ id: 'u', role: 'user', content: 'Asked', createdAt: T, notSaved: 'left' }} />
    </>);
    expect(document.querySelector('.chat-message-unsaved')).toBeNull();
  });
});
