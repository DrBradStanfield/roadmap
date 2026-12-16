// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { sendMessage } from '../lib/chat-api';
import { postSync, subscribeSync } from '../lib/chat-sync';
import { tellChats } from './chatStore';
import { useChatState } from './useChatState';

vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => 'first' }));
vi.mock('../lib/chat-api', () => ({ sendMessage: vi.fn(() => new Promise(() => {})) }));

const mount = () => renderHook(() => useChatState({ isLoggedIn: false })).result;
const flush = () => act(() => { vi.advanceTimersByTime(40); });
beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
});

it.each(['own', 'remote'] as const)('US-11 AC21 — a landed %s erase clears the box and cancels its queued draft', (by) => {
  const chat = mount();
  const heard = vi.fn();
  const stop = subscribeSync(heard);
  act(() => chat.current.actions.handleInputChange('x'.repeat(8001)));
  act(() => tellChats({ type: 'erase-state', moving: by }));
  act(() => tellChats({ type: 'erase-state', moving: 'none' }));
  expect(chat.current.state.inputText).toHaveLength(8000);
  expect(chat.current.state.error).toContain('cut');
  act(() => {
    tellChats({ type: 'erase-shown', erase: 'second', by });
    void chat.current.actions.handleSend();
  });
  expect(sendMessage).not.toHaveBeenCalled();
  flush();
  stop();
  expect(chat.current.state).toMatchObject({ inputText: '', error: null });
  expect(heard).not.toHaveBeenCalled();
  expect(chat.current.state.messages).toEqual([]);
});

it('US-11 AC21 — a draft already posted before erase cannot replace a new question', () => {
  const chat = mount();
  postSync({ instanceId: 'other', type: 'input', ts: 1, payload: { text: 'old', erase: 'first', cut: false } });
  act(() => tellChats({ type: 'erase-shown', erase: 'second', by: 'own' }));
  act(() => chat.current.actions.handleInputChange('new'));
  flush();
  expect(chat.current.state.inputText).toBe('new');
});

it('US-15 AC26 — the cut notice follows the mirrored paste and clears on a short edit', () => {
  const a = mount();
  const b = mount();
  act(() => a.current.actions.handleInputChange('x'.repeat(8001)));
  flush();
  expect(b.current.state.inputText).toHaveLength(8000);
  expect(b.current.state.error).toBe('Your message was cut at 8,000 characters.');
  act(() => b.current.actions.handleInputChange('short'));
  flush();
  expect(a.current.state).toMatchObject({ inputText: 'short', error: null });
});

it('US-15 AC26 — Send reads the mirrored edit before the next render', () => {
  const chat = mount();
  postSync({ instanceId: 'other', type: 'input', ts: 1, payload: { text: 'latest', erase: 'first', cut: false } });
  act(() => {
    vi.advanceTimersByTime(1);
    void chat.current.actions.handleSend();
  });
  expect(vi.mocked(sendMessage).mock.calls[0]?.[0]).toBe('latest');
  flush();
});
