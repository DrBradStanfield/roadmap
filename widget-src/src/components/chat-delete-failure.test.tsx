// @vitest-environment jsdom
/** US-15 AC46b: a chat whose delete failed or got no answer says so beside its row. Synthetic chats; chat-api is mocked. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';

vi.mock('../lib/chat-sync', () => ({ generateInstanceId: () => 'tab', postInputSync: vi.fn(), postSync: vi.fn(), subscribeSync: () => () => {} }));
vi.mock('../lib/chat-api', () => ({
  getChatGate: () => null, sendMessage: vi.fn(), loadConversation: vi.fn(async () => []), deleteConversation: vi.fn(),
  listConversations: vi.fn(async () => ({ conversations: [{ id: 'A', title: 'Thread A' }, { id: 'B', title: 'Thread B' }] })),
}));
vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => 'erase-1' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/observe-visibility', () => ({ observeVisibility: (_el: Element, on: (v: boolean) => void) => { on(true); return () => {}; } }));

import { deleteConversation, type DeleteOutcome } from '../lib/chat-api';
import { ChatEmbed } from './ChatEmbed';
import { ChatSection } from './ChatSection';

const WORDS = 'This chat may not have been deleted. Please try again.';
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const alerts = () => screen.queryAllByRole('alert').map((el) => [el.previousElementSibling!.querySelector('.chat-thread-title')!.textContent, el.textContent]);
const click = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); await wait(0); };
const ask = (title: string) => click(`Delete conversation ${title}`);
const press = async (title: string) => { await ask(title); await click(`Confirm Delete ${title}`); };

const settle: Array<{ answer: (outcome: DeleteOutcome) => void; fail: (e: Error) => void }> = [];
const answer = (outcome: DeleteOutcome) => act(async () => { settle.at(-1)!.answer(outcome); });
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(deleteConversation).mockClear();
  vi.mocked(deleteConversation).mockImplementation(() => new Promise((yes, fail) => { settle.push({ answer: yes, fail }); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe.each([
  ['the chat beside the plan', () => <ChatEmbed isLoggedIn />, 'Show conversations'],
  ['the chat bubble', () => <ChatSection isLoggedIn />, 'History'],
])('US-15 AC46b: %s', (_name, chat, open) => {
  const openHistory = async () => { const view = render(chat()); await wait(0); await click(open); return view; };

  it('US-15 AC46e: the first press deletes nothing, the second deletes that chat', async () => {
    await openHistory();
    await ask('Thread A');
    await ask('Thread B');
    expect(deleteConversation).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Confirm Delete Thread A' })).toBeNull();
    await click('Confirm Delete Thread B');
    expect(vi.mocked(deleteConversation).mock.calls).toEqual([['B']]);
    await answer('deleted');
    expect([screen.queryByText('Thread A') !== null, screen.queryByText('Thread B')]).toEqual([true, null]);
  });

  it('each chat whose delete fails gets one alert under its own row, a redraw keeps it, and a new try clears it', async () => {
    const view = await openHistory();
    await press('Thread A');
    await answer('failed');
    const first = screen.getByRole('alert');
    view.rerender(chat());
    expect(screen.getByRole('alert')).toBe(first);
    await press('Thread B');
    await act(async () => { settle.at(-1)!.fail(new Error('offline')); });
    expect(alerts()).toEqual([['Thread A', WORDS], ['Thread B', WORDS]]);
    await press('Thread A');
    expect(alerts()).toEqual([['Thread B', WORDS]]);
    await answer('failed');
    expect(screen.getAllByRole('alert')[0]).not.toBe(first);
  });

  it('a guest chat the server no longer knows as theirs keeps its row and says when the text goes (AC6a)', async () => {
    await openHistory();
    await press('Thread A');
    await answer('elsewhere');
    expect(alerts()).toEqual([['Thread A', 'This chat could not be deleted from this connection. Its text is removed automatically within 30 days.']]);
  });

  it('a second try after a lost answer never says the chat was not deleted (AC6a)', async () => {
    await openHistory();
    await press('Thread A');
    await answer('failed');
    await press('Thread A');
    await answer('elsewhere');
    expect(alerts()).toEqual([['Thread A', WORDS]]);
  });

  it('no answer in 20 seconds says so once, and a late yes takes the row and the line away', async () => {
    await openHistory();
    await press('Thread A');
    await answer('failed');
    await wait(1);
    await press('Thread A');
    await wait(19_999);
    expect(alerts()).toEqual([]);
    await wait(1);
    const first = screen.getByRole('alert');
    await answer('failed');
    expect(screen.getByRole('alert')).toBe(first);
    await press('Thread A');
    await wait(20_000);
    expect(alerts()).toEqual([['Thread A', WORDS]]);
    await answer('deleted');
    expect([screen.queryByText('Thread A'), alerts()]).toEqual([null, []]);
  });
});

it('US-15 AC46b: a failure that lands while History is closed shows when it is opened again', async () => {
  render(<ChatSection isLoggedIn />);
  await click('History');
  await press('Thread A');
  await click('Back');
  await answer('failed');
  expect(alerts()).toEqual([]);
  await click('History');
  expect(alerts()).toEqual([['Thread A', WORDS]]);
});

it('US-15 AC46e: Escape takes the question back and leaves the chat bubble open', async () => {
  const onClose = vi.fn();
  render(<ChatSection isLoggedIn onClose={onClose} />);
  await click('History');
  await ask('Thread A');
  const confirm = screen.getByRole('button', { name: 'Confirm Delete Thread A' });
  fireEvent.keyDown(confirm, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Delete conversation Thread A' })).toBe(confirm);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(confirm, { key: 'Escape' }); // with nothing asked, Escape closes the chat as before
  expect(onClose).toHaveBeenCalledOnce();
});
