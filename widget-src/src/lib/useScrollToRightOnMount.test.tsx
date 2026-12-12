// @vitest-environment jsdom
// US-62 AC11: the mount scroll pins a grid that mounts visible to its right edge (the newest column),
// and leaves a grid that mounts hidden to whoever shows it. jsdom gives every element an empty
// getClientRects(), so each test sets the layout box itself.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { useScrollToRightOnMount } from './useScrollToRightOnMount';

let visible = true;
let left = 0;
let writes = 0;

function Grid({ cols }: { cols: number }) {
  const ref = useScrollToRightOnMount<HTMLDivElement>([cols]);
  return <div ref={el => {
    ref.current = el;
    if (!el || el.dataset.stubbed) return;
    el.dataset.stubbed = '1';
    el.getClientRects = () => (visible ? [new DOMRect(0, 0, 334, 100)] : []) as unknown as DOMRectList;
    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => 488 });
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => 334 });
    Object.defineProperty(el, 'scrollLeft', { configurable: true, get: () => left,
      set: (v: number) => { writes++; left = Math.min(Math.max(v, 0), 154); } });
  }} />;
}

const mount = (isVisible: boolean) => {
  visible = isVisible; left = 0; writes = 0;
  vi.useFakeTimers();
  return render(<Grid cols={3} />);
};

afterEach(() => { vi.useRealTimers(); });

describe('US-62 AC11: useScrollToRightOnMount', () => {
  it('a grid that mounts visible opens at its right edge, and a later column count does not pull the user back', () => {
    const view = mount(true);
    vi.advanceTimersByTime(0);
    expect(left).toBe(154);
    vi.advanceTimersByTime(600);
    left = 40; // the user scrolls back
    view.rerender(<Grid cols={4} />);
    vi.advanceTimersByTime(600);
    expect(left).toBe(40);
  });

  it('a grid that mounts hidden is never scrolled, even when it shows inside the retry window', () => {
    mount(false);
    vi.advanceTimersByTime(0);
    visible = true; // the table opens 60ms after load
    vi.advanceTimersByTime(600);
    expect(writes).toBe(0);
    expect(left).toBe(0);
  });
});
