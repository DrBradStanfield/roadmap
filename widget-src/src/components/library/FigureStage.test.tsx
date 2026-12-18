// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { palette } from '@roadmap/health-core/library/figures/palette';
import { waistHeight as scene } from '@roadmap/health-core/library/figures/waist-height';
import { FigureFrame, FigureStage } from './FigureStage';
import { LibraryReader } from './LibraryReader';
import { ReadingBlocks } from './ReadingBlocks';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('US-77 AC36 draws the first, middle and finished frames', () => {
  const view = render(<FigureFrame scene={scene} t={0}/>);
  const svg = view.getByRole('img', { name: 'Illustration' });
  expect(svg.getAttribute('viewBox')).toBe('0 0 1.6 1');
  expect(svg.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  const layer = (name: string) => svg.querySelector('[data-layer="' + name + '"]')!;
  expect(layer('body').querySelectorAll('ellipse')).toHaveLength(5);
  expect(layer('body').querySelectorAll('path')).toHaveLength(6);
  expect(layer('body').querySelectorAll('stop')).toHaveLength(4);
  expect(layer('body').querySelectorAll('path')[1].getAttribute('d')).toContain('C');
  expect(layer('band').getAttribute('opacity')).toBe('0');
  expect(layer('bracket').getAttribute('stroke')).toBe('none');
  view.rerender(<FigureFrame scene={scene} t={0.5}/>);
  expect(layer('band').getAttribute('opacity')).toBe('1');
  expect(layer('bracket').getAttribute('stroke')).toBe('var(--figure-rule)');
  expect(layer('half').querySelector('line')?.getAttribute('y1')).toBe('0.5');
  expect(layer('tape').querySelector('path')?.getAttribute('d')).toMatch(/^M1.04 0.94L/);
  for (const t of [0.9, 1]) {
    view.rerender(<FigureFrame scene={scene} t={t}/>);
    expect(layer('tape').querySelector('path')?.getAttribute('d')).toBe('M1.04 0.5L1.088 0.5L1.088 0.94L1.04 0.94Z');
    expect(layer('band').getAttribute('opacity')).toBe('0.5');
    expect(layer('tick-19').getAttribute('opacity')).toBe('0.8');
  }
});

it('places the drawing after the words, or first when the section leads with it', () => {
  const view = render(<LibraryReader id="weight-waist"/>);
  expect(view.getAllByRole('img')).toHaveLength(1);
  expect(view.getByText('What it is').parentElement?.lastElementChild?.querySelector('svg')).toBeTruthy();
  view.rerender(<ReadingBlocks sections={[{ heading: 'Test', figure: 'waistHeight', figurePlace: 'leads',
    pieces: [{ kind: 'paragraph', text: 'Words' }] }]}/>);
  expect(view.getByText('Words').previousElementSibling?.querySelector('svg')).toBeTruthy();
  view.rerender(<LibraryReader id="blood-pressure"/>);
  expect(view.queryByRole('img')).toBeNull();
  expect(view.getByText('Measuring at home')).toBeTruthy();
});

function browser() {
  let intersect: (visible: boolean) => void;
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = visible => cb([{ isIntersecting: visible }]);
    }
    observe() {}
    disconnect = disconnect;
  });
  let now = 0, id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => frames.delete(handle));
  return {
    frames, disconnect, visible: (value: boolean) => act(() => intersect(value)),
    advance: (ms: number) => act(() => {
      now += ms;
      for (const [key, cb] of [...frames]) {
        frames.delete(key);
        cb(now);
      }
    }),
  };
}

it('waits for visibility, pauses offscreen, settles once, replays and releases the frame', () => {
  const { frames, visible, advance, disconnect } = browser();
  const view = render(<FigureStage scene={scene}/>);
  const band = () => view.container.querySelector('[data-layer="band"]')?.getAttribute('opacity');
  expect(frames.size).toBe(0);
  visible(true);
  advance(1750);
  expect(band()).toBe('1');
  visible(false);
  expect(frames.size).toBe(0);
  advance(4000);
  visible(true);
  advance(875);
  expect(Number(band())).toBeGreaterThan(0.5);
  expect(Number(band())).toBeLessThan(1);
  advance(875);
  expect(band()).toBe('0.5');
  expect(frames.size).toBe(0);
  expect(disconnect).toHaveBeenCalledOnce();
  fireEvent.click(view.getByRole('button', { name: 'Replay' }));
  expect(band()).toBe('0');
  visible(true);
  expect(frames.size).toBe(1);
  view.unmount();
  expect(frames.size).toBe(0);
  expect(disconnect).toHaveBeenCalledTimes(2);
});

it.each(['light', 'strongLight'] as const)('uses the tool’s %s palette on a dark system', mode => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' ||
      (mode === 'strongLight' && query === '(prefers-contrast: more)'),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const view = render(<div className="health-tool"><div className="hr-library">
    <FigureStage scene={scene}/>
  </div></div>);
  const style = getComputedStyle(view.getByRole('img'));
  for (const [key, values] of Object.entries(palette)) {
    expect(style.getPropertyValue('--figure-' + key)).toBe(values[mode]);
  }
});

it('shows the last frame immediately under reduced motion with increased contrast', () => {
  const { frames } = browser();
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const view = render(<FigureStage scene={scene}/>);
  const svg = view.getByRole('img');
  expect(svg.style.getPropertyValue('--figure-edge')).toBe(palette.edge.strongLight);
  expect(Number(svg.querySelector('[data-layer="outline"]')?.getAttribute('stroke-width'))).toBeCloseTo(0.0112, 6);
  expect(svg.querySelector('[data-layer="tape"] path')?.getAttribute('d')).toMatch(/^M1.04 0.5L/);
  expect(view.queryByRole('button')).toBeNull();
  expect(frames.size).toBe(0);
});
