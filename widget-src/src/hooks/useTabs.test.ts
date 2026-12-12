// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { panelDomId } from '../components/BottomTabBar';
import { useTabs } from './useTabs';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([999, 58, 56, 55])('US-20 AC6 aligns a new panel within one pixel after landing at %i', landing => {
  vi.useFakeTimers();
  const root = document.createElement('div');
  const { result } = renderHook(() => useTabs({ current: root }, true));
  const panel = document.createElement('div');
  panel.id = panelDomId(result.current.tabIds, 'chat');
  document.body.append(panel);
  let y = 2000;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
  vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 57 - y));
  const scroll = vi.fn(({ top }: ScrollToOptions) => { y = top!; }).mockImplementationOnce(() => { y = landing; });
  vi.stubGlobal('scrollTo', scroll);
  try {
    act(() => result.current.selectTab('chat'));
    expect(scroll).toHaveBeenCalledWith({ top: 57, behavior: 'instant' });
    expect(y).toBe(landing);
    vi.advanceTimersToNextFrame();
    expect(Math.abs(panel.getBoundingClientRect().top)).toBeLessThanOrEqual(1);
    expect(scroll).toHaveBeenCalledTimes(Math.abs(landing - 57) > 1 ? 2 : 1);
    y = 300;
    vi.advanceTimersToNextFrame();
    expect(y).toBe(300);
    act(() => result.current.selectTab('health'));
    act(() => result.current.selectTab('chat'));
    vi.advanceTimersToNextFrame();
    expect(y).toBe(300);
  } finally {
    panel.remove();
  }
});

it('US-20 AC6 drops the landing check when another tab shows before the next frame', () => {
  vi.useFakeTimers();
  const root = document.createElement('div');
  const { result } = renderHook(() => useTabs({ current: root }, true));
  const panel = document.createElement('div');
  panel.id = panelDomId(result.current.tabIds, 'chat');
  document.body.append(panel);
  let y = 2000;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
  vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 57 - y));
  const scroll = vi.fn(({ top }: ScrollToOptions) => { y = top!; }).mockImplementationOnce(() => { y = 999; });
  vi.stubGlobal('scrollTo', scroll);
  try {
    act(() => result.current.selectTab('chat'));
    act(() => result.current.selectTab('health'));
    const calls = scroll.mock.calls.length;
    vi.advanceTimersToNextFrame();
    expect(scroll).toHaveBeenCalledTimes(calls);
  } finally {
    panel.remove();
  }
});
