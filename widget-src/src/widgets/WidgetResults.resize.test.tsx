// @vitest-environment jsdom
/**
 * US-74 AC3a: the waist-to-height scale (a 0.35 to 0.65 bar with a marker, drawn on a canvas
 * at its box's width) is drawn again when its box changes width: a turned phone or a resized
 * window. It was drawn only when the result changed, so the old bitmap was stretched to the
 * new width (the marker an ellipse, the bar blurred). jsdom draws no canvas, so the 2D context
 * and the box's size are stubs; a real browser run is in the PR's probe log. Synthetic values only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { ResultsView } from './WidgetResults';
import type { Results } from './body-measures';

let boxWidth = 354;
const watchers: Array<{ fire: () => void; observed: Element[]; disconnected: boolean }> = [];
const resultsFor = (waistCm: number): Results => {
  const tiles = statTiles(calculateHealthResults({ heightCm: 175, waistCm, sex: 'male' }, 'si'), { unitSystem: 'si' });
  return { whtr: tiles.find((t) => t.key === 'whtr'), target: '<87.5 cm' };
};
const scaleOf = (container: HTMLElement) => container.querySelector<HTMLCanvasElement>('canvas.hr-widget-scale')!;
const resize = (width: number) => { boxWidth = width; act(() => { for (const w of watchers) if (!w.disconnected) w.fire(); }); };

beforeEach(() => {
  boxWidth = 354;
  watchers.length = 0;
  vi.stubGlobal('devicePixelRatio', 3);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('hr-widget-scale') ? boxWidth : 92;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('hr-widget-scale') ? 22 : 30;
  });
  const noop = () => {};
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: noop, clearRect: noop, beginPath: noop, moveTo: noop, arcTo: noop, closePath: noop, fill: noop,
    fillRect: noop, arc: noop, stroke: noop, fillText: noop, measureText: () => ({ width: 60 }),
  } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ResizeObserver', class {
    entry: { fire: () => void; observed: Element[]; disconnected: boolean };
    constructor(fire: () => void) { this.entry = { fire, observed: [], disconnected: false }; watchers.push(this.entry); }
    observe(el: Element) { this.entry.observed.push(el); }
    disconnect() { this.entry.disconnected = true; }
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('US-74 AC3a: the waist-to-height scale is drawn at its box\'s width after the box changes', () => {
  it('a wider box, then a narrower one, each gets a bitmap of its own width', () => {
    const { container } = render(<ResultsView results={resultsFor(80)} />);
    const scale = scaleOf(container);
    expect(scale.width).toBe(354 * 3);
    expect(scale.height).toBe(22 * 3);
    resize(524);
    expect(scale.width).toBe(524 * 3);
    resize(354);
    expect(scale.width).toBe(354 * 3);
  });

  it('watches the scale itself, and stops when the result changes or the results go', () => {
    const { container, rerender, unmount } = render(<ResultsView results={resultsFor(80)} />);
    const live = () => watchers.filter((w) => !w.disconnected);
    expect(live().map((w) => w.observed)).toEqual([[scaleOf(container)]]);
    rerender(<ResultsView results={resultsFor(95)} />);
    expect(live()).toHaveLength(1);
    expect(live()[0].observed).toEqual([scaleOf(container)]);
    unmount();
    expect(live()).toHaveLength(0);
  });

  it('a new result still draws at once, at the box\'s width now', () => {
    const { container, rerender } = render(<ResultsView results={resultsFor(80)} />);
    boxWidth = 400;
    rerender(<ResultsView results={resultsFor(95)} />);
    expect(scaleOf(container).width).toBe(400 * 3);
  });

  it('control: where the canvas does not draw, nothing is watched', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    render(<ResultsView results={resultsFor(80)} />);
    expect(watchers).toHaveLength(0);
  });

  it('control: a browser without ResizeObserver draws once, without an error', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const { container } = render(<ResultsView results={resultsFor(80)} />);
    expect(scaleOf(container).width).toBe(354 * 3);
  });
});
