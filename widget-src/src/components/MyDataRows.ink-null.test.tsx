// @vitest-environment jsdom
/**
 * US-62 AC8b (Sentry JAVASCRIPT-REMIX-80, 2026-12-13): where the browser cannot measure the
 * font's ink, the row still draws and the tool keeps running. On one iPhone (iOS 26.0 Safari)
 * the canvas's `measureText` answered nothing, `inkOf` destructured it, and the throw inside the
 * row's layout effect took the whole tool down to "Something went wrong", twice. The trend then
 * fills its box, as it does while a measurement is still settling.
 * Its own file: `inkOf` keeps the first canvas context it gets for the life of the module.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MetricRows, type RowModel } from './MyDataRows';

const ownLines = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
const rect = (top: number, height: number, width = 100) =>
  ({ x: 0, y: top, top, left: 0, width, height, right: width, bottom: top + height, toJSON: () => ({}) }) as DOMRect;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.classList.contains('md-row-name') || this.classList.contains('md-row-trend') ? rect(100, 36, 56) : rect(0, 0);
  });
  Range.prototype.getClientRects = () => [rect(110, 20)] as unknown as DOMRectList;
  // The field's shape: a context that measures nothing.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    { font: '', measureText: () => undefined } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  if (ownLines) Object.defineProperty(Range.prototype, 'getClientRects', ownLines);
  else delete (Range.prototype as Partial<Range>).getClientRects;
});

const row: RowModel = {
  subject: { kind: 'core', metric: 'waist' }, label: 'Waist-to-height', target: 'Normal <0.5', day: '2025-02-01',
  latest: '0.53', previous: '0.50', unit: '', trend: [0.4, 0.6, 0.5], tint: '#5b5bd6', status: 'warn', graded: 'waist',
};

it('US-62 AC8b: draws the row, its trend filling its box, when measureText answers nothing', () => {
  const { container } = render(<MetricRows rows={[row]} onOpen={() => {}}/>);
  expect(container.querySelector('.md-row-latest')?.textContent).toBe('0.53');
  const svg = container.querySelector('svg.md-row-trend')!;
  expect(svg.getAttribute('height')).toBe('36');
  expect(svg.querySelector('g')?.getAttribute('transform') ?? 'translate(0,0)').toBe('translate(0,0)');
  const ys = [...svg.querySelector('path[fill="none"]')!.getAttribute('d')!.matchAll(/,([\d.]+)/g)].map(m => Number(m[1]));
  expect(Math.min(...ys)).toBeCloseTo(2, 1);
  expect(Math.max(...ys)).toBeCloseTo(34, 1);
});
