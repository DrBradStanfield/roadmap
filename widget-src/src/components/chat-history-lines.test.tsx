// @vitest-environment jsdom
/**
 * US-15 AC84: History after a failed list read says "Chat history unavailable", never the old titles or
 * "No conversations yet". Synthetic chat; the transports are mocked at chat-api.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { render, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ChatConversation, SendMessageResult } from '../lib/chat-api';
import type { SaveChange } from '@roadmap/health-core/chat-save';

const sends = vi.hoisted(() => [] as Array<(r: unknown) => void>);
const shown = vi.hoisted(() => [] as Array<(v: boolean) => void>);
vi.mock('../lib/chat-sync', () => ({
  generateInstanceId: () => 'tab', postInputSync: vi.fn(), postSync: vi.fn(), subscribeSync: () => () => {},
}));
vi.mock('../lib/chat-api', () => ({
  getChatGate: () => null,
  sendMessage: vi.fn(() => new Promise((resolve) => { sends.push(resolve); })),
  listConversations: vi.fn(), loadConversation: vi.fn(), deleteConversation: vi.fn(),
}));
vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => 'erase-1' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureMessage: vi.fn(), captureException: vi.fn() } }));
vi.mock('../lib/observe-visibility', () => ({
  observeVisibility: (_el: Element, on: (v: boolean) => void) => { shown.push(on); on(true); return () => {}; },
}));
vi.mock('./ChatKeyGate', () => ({ ChatKeyGate: () => null }));

import { listConversations } from '../lib/chat-api';
import { ChatEmbed } from './ChatEmbed';
import { HISTORY_UNAVAILABLE } from './ChatThreadList';

const conversations: ChatConversation[] = [{ id: 'A', title: 'Thread A', updatedAt: 'x', createdAt: 'x' }];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const history = () => document.querySelector<HTMLElement>('.chat-embed-thread-list')!;
const historyText = () => history().textContent;

async function ask(text: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
}
async function land(result: SendMessageResult, saved?: Promise<SaveChange[]>) {
  await act(async () => { sends.at(-1)!({ result, error: null, saved }); });
  await settle();
}
/** The panel scrolls back into view: the chat is opened again (AC64a). */
async function reenter() {
  await act(async () => { shown.at(-1)!(true); });
  await settle();
}

beforeEach(() => {
  sends.length = 0;
  shown.length = 0;
  vi.mocked(listConversations).mockReset().mockResolvedValue({ conversations } as never);
});
afterEach(cleanup);

describe('US-15 AC84: History after a failed list read', () => {
  it('says exactly "Chat history unavailable", not "No conversations yet"', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce(null as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    expect(HISTORY_UNAVAILABLE).toBe('Chat history unavailable');
    expect(historyText()).toBe(`Delete conversation+ New Chat${HISTORY_UNAVAILABLE}`);
    expect(historyText()).not.toContain('No conversations yet');
  });

  it('a slow list that lands after the first answer keeps the new chat in History (US-15 AC64b)', async () => {
    let landList: (r: unknown) => void = () => {};
    vi.mocked(listConversations).mockReturnValueOnce(new Promise((r) => { landList = r; }) as never);
    render(<ChatEmbed isLoggedIn />);
    await ask('A question');
    await land({ conversationId: 'N', messageId: 'r1', content: 'An answer' });
    expect(historyText()).toContain('A question');
    await act(async () => { landList({ conversations }); });
    const rows = [...history().querySelectorAll('.chat-thread-title')].map((r) => r.textContent);
    expect(rows).toEqual(['A question', 'Thread A']);
    expect(listConversations).toHaveBeenCalledTimes(1);
  });

  it('a screen reader is told of it: the line is a status', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce(null as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    expect(within(history()).getByRole('status').textContent).toBe(HISTORY_UNAVAILABLE);
  });

  it('says it instead of the titles it holds, a thread this page started included, while reads still fail', async () => {
    vi.mocked(listConversations).mockResolvedValue(null as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('A question');
    await land({ conversationId: 'N', messageId: 'r1', content: 'An answer' });
    expect(historyText()).not.toContain('A question');
    expect(historyText()).toContain(HISTORY_UNAVAILABLE);
  });

  it('a later read that gets through shows the list in its place', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce(null as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    expect(historyText()).toContain(HISTORY_UNAVAILABLE);
    await reenter();
    expect(historyText()).toContain('Thread A');
    expect(historyText()).not.toContain(HISTORY_UNAVAILABLE);
    expect(within(history()).queryByRole('status')).toBeNull();
  });

  it('a later turn that gets through reads the list again, so the titles come back without closing the panel', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce(null as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    await ask('A question');
    await land({ conversationId: 'N', messageId: 'r1', content: 'An answer' });
    expect(historyText()).toContain('Thread A');
    expect(historyText()).not.toContain(HISTORY_UNAVAILABLE);
    expect(listConversations).toHaveBeenCalledTimes(2);
  });

  it('a turn whose re-read fails again: its history save that gets through reads once more (AC89)', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce(null as never).mockResolvedValueOnce(null as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    let resolveSave: (c: SaveChange[]) => void = () => {};
    const saved = { promise: new Promise<SaveChange[]>((r) => { resolveSave = r; }), resolve: (c: SaveChange[]) => resolveSave(c) };
    await ask('A question');
    await land({ conversationId: 'N', messageId: 'r1', content: 'An answer' }, saved.promise);
    expect(historyText()).toContain(HISTORY_UNAVAILABLE);
    expect(listConversations).toHaveBeenCalledTimes(2);
    await act(async () => { saved.resolve([{ id: 'r1', state: 'saved' }]); });
    await settle();
    expect(historyText()).toContain('Thread A');
    expect(listConversations).toHaveBeenCalledTimes(3);
  });

  it('while the list is being read it says neither line; the answer decides (US-15 AC84a)', async () => {
    const lands: Array<(r: unknown) => void> = [];
    vi.mocked(listConversations).mockImplementation(() => new Promise((r) => { lands.push(r); }) as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    expect(historyText()).toBe('Delete conversation+ New Chat');
    await act(async () => { lands[0](null); });
    expect(historyText()).toContain(HISTORY_UNAVAILABLE);
    await reenter();
    expect(historyText()).toBe('Delete conversation+ New Chat');
    await act(async () => { lands[1]({ conversations: [] }); });
    expect(historyText()).toContain('No conversations yet');
  });

  it('control: a list read and truly empty still says "No conversations yet"', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce({ conversations: [] } as never);
    render(<ChatEmbed isLoggedIn />);
    await settle();
    expect(historyText()).toContain('No conversations yet');
    expect(historyText()).not.toContain(HISTORY_UNAVAILABLE);
  });

  it('control: a list that reads shows its titles and no such line', async () => {
    render(<ChatEmbed isLoggedIn />);
    await settle();
    expect(historyText()).toContain('Thread A');
    expect(historyText()).not.toContain(HISTORY_UNAVAILABLE);
  });
});

it('US-15 distinguishes a reply with an unanswered history write', async () => {
  render(<ChatEmbed isLoggedIn />);
  await settle();
  await ask('A question');
  await land({ conversationId: 'N', messageId: 'r1', content: 'An answer' }, Promise.resolve([{ id: 'r1', state: 'unknown' }]));
  expect(screen.getByText('This reply may not be in your chat history yet.')).toBeTruthy();
  await ask('Second');
  await land({ conversationId: 'N', messageId: 'r2', content: 'Second answer' }, Promise.resolve([{ id: 'r1', state: 'held' }, { id: 'r2', state: 'held' }]));
  expect(screen.getByText('This reply may not be in your chat history yet.')).toBeTruthy();
  expect(screen.getByText('This reply was not saved to your chat history.')).toBeTruthy();
  await ask('Third');
  await land({ conversationId: 'N', messageId: 'r3', content: 'Third answer' }, Promise.resolve([{ id: 'r1', state: 'saved' }]));
  expect(screen.queryByText('This reply may not be in your chat history yet.')).toBeNull();
});
