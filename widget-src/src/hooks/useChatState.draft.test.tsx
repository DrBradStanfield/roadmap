// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { sendMessage } from '../lib/chat-api';
import { postSync, subscribeSync } from '../lib/chat-sync';
import { tellChats } from './chatStore';
import { useChatState } from './useChatState';

let shown = 'first';
vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => shown }));
vi.mock('../lib/chat-api', () => ({ sendMessage: vi.fn(() => new Promise(() => {})) }));

const mount = () => renderHook(() => useChatState({ isLoggedIn: false })).result;
const flush = () => act(() => { vi.advanceTimersByTime(40); });
beforeEach(() => { shown = 'first'; vi.clearAllMocks(); vi.useFakeTimers(); });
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

it('US-11 AC21 — tool and storefront mirror both ways and still hear older bundles', () => {
  const tool = mount();
  shown = '';
  const shop = mount();
  act(() => tool.current.actions.handleInputChange('tool'));
  flush();
  expect(shop.current.state.inputText).toBe('tool');
  act(() => shop.current.actions.handleInputChange('shop'));
  flush();
  expect(tool.current.state.inputText).toBe('shop');
  postSync({ instanceId: 'old', type: 'input', payload: { text: 'legacy' }, ts: Date.now() });
  flush();
  expect(tool.current.state.inputText).toBe('legacy');
  expect(shop.current.state.inputText).toBe('legacy');
});

it.each(['', 'first'])('US-11 AC21 — another tab clears the draft under "%s" and late input stays gone', async (identity) => {
  shown = identity;
  const chat = mount();
  act(() => chat.current.actions.handleInputChange('x'.repeat(8001)));
  const ts = Date.now();
  const tool = new BroadcastChannel('hr_chat_sync');
  const heard: string[] = [];
  const delivered = new Promise<void>((resolve) => {
    const stop = subscribeSync(msg => {
      heard.push(msg.type);
      if (msg.type === 'draft-erased') resolve();
    });
    onTestFinished(() => { stop(); tool.close(); });
  });
  await act(async () => {
    tool.postMessage({ instanceId: 'tool', type: 'draft-erased', payload: { erase: 'second' }, ts });
    await delivered;
  });
  flush();
  expect(heard).toEqual(['draft-erased']);
  expect(chat.current.state).toMatchObject({ inputText: '', error: null });
  act(() => chat.current.actions.handleInputChange('new'));
  postSync({ instanceId: 'late', type: 'input', payload: { text: 'old', erase: '', cut: true }, ts });
  flush();
  expect(chat.current.state).toMatchObject({ inputText: 'new', error: null });
  postSync({ instanceId: 'shop', type: 'input', payload: { text: 'fresh', erase: '' }, ts: Date.now() });
  flush();
  expect(chat.current.state.inputText).toBe('fresh');
});

it('US-11 AC21 — a delayed frame dates its draft to the edit', () => {
  const chat = mount();
  const heard = vi.fn();
  const stop = subscribeSync(heard);
  const ts = Date.now();
  act(() => chat.current.actions.handleInputChange('pending'));
  flush();
  stop();
  expect(heard).toHaveBeenCalledWith(expect.objectContaining({ type: 'input', ts }));
});
