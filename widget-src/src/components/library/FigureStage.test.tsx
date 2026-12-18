// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { palette } from '@roadmap/health-core/library/figures/palette';
import { waistHeight as scene } from '@roadmap/health-core/library/figures/waist-height';
import { bloodPressure } from '@roadmap/health-core/library/figures/blood-pressure';
import { LIBRARY_PAGES } from '@roadmap/health-core/library/index';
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
  const gradient = layer('body').querySelector('linearGradient')!.id;
  expect(gradient).toMatch(/^figure-[a-zA-Z0-9_-]+-2$/);
  expect(layer('body').getAttribute('fill')).toBe('url(#' + gradient + ')');
  const clip = gradient.slice(0, -1) + (scene.layers.length - 1) + '-clip';
  expect(layer('tab').querySelector('clipPath')!.id).toBe(clip);
  expect(layer('tab').getAttribute('clip-path')).toBe('url(#' + clip + ')');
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
  // US-77 AC37: round strokes join round; the others butt and miter at limit 4, as the iPhone draws them.
  expect(['stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit'].map(a => layer('outline').getAttribute(a))).toEqual(['butt', 'miter', '4']);
  expect(['stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit'].map(a => layer('bracket').getAttribute(a))).toEqual(['round', 'round', null]);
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
});

it('US-77 AC38 the blood pressure guide shows one drawing, above the words of "Measuring at home"; no other page changes', () => {
  const view = render(<LibraryReader id="blood-pressure"/>);
  expect(view.getAllByRole('img')).toHaveLength(1);
  const heading = view.getByText('Measuring at home');
  expect(heading.nextElementSibling?.className).toBe('hr-figure');
  expect(heading.nextElementSibling?.querySelector('[data-layer="cuff"]')).toBeTruthy();
  view.unmount();
  for (const { id } of LIBRARY_PAGES) {
    const page = render(<LibraryReader id={id}/>);
    expect(page.queryAllByRole('img').length, id).toBe(['weight-waist', 'blood-pressure'].includes(id) ? 1 : 0);
    page.unmount();
  }
});

it('US-77 AC38 draws a rect with circular corners, nothing for a rect of no width, an arc, and turns a layer', () => {
  const view = render(<FigureFrame scene={bloodPressure} t={0}/>);
  const layer = (name: string) => view.container.querySelector('[data-layer="' + name + '"]')!;
  const monitor = layer('monitor').querySelector('rect')!;
  [0.98, 0.335, 0.22, 0.145, 0.022, 0.022].forEach((v, i) =>
    expect(Number(monitor.getAttribute(['x', 'y', 'width', 'height', 'rx', 'ry'][i]))).toBeCloseTo(v, 12));
  const cuff = () => layer('cuff').querySelector('rect')!;
  expect([cuff().getAttribute('rx'), cuff().getAttribute('height')]).toEqual(['0.0425', '0.085']);
  expect(layer('bars').querySelectorAll('rect')).toHaveLength(0);
  expect(layer('body').getAttribute('transform')).toBe('translate(0 -0.03) rotate(0)');
  expect(layer('hand').getAttribute('opacity')).toBe('0');
  view.rerender(<FigureFrame scene={bloodPressure} t={1}/>);
  expect(layer('bars').querySelectorAll('rect')).toHaveLength(3);
  expect(layer('bars').querySelector('rect')!.getAttribute('rx')).toBe('0.007');
  expect(layer('body').getAttribute('transform')).toBe('translate(0 0) rotate(0)');
  expect(layer('hand').getAttribute('transform')).toBe('translate(1.38 0.2) rotate(360)');
  expect(layer('cuff').getAttribute('transform')).toMatch(/^translate\(0\.4891 0\.3575\) rotate\(38\.8/);
  expect(layer('cuff').getAttribute('fill')).toMatch(/^url\(#figure-/);
  // The wedge, all the way round: a line to twelve o'clock, then four quarter arcs back to it.
  const wedge = layer('sweep').querySelector('path')!.getAttribute('d')!;
  expect(wedge).toMatch(/^M1\.38 0\.2L1\.38 0\.148\d*C/);
  expect(wedge.match(/C/g)).toHaveLength(4);
  expect(wedge).toMatch(/ 1\.38 0\.148\d*Z$/);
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
  advance(4000);
  expect(Number(band())).toBeLessThan(1);
  for (let i = 0; i < 16; i++) advance(100);
  advance(50);
  expect(band()).toBe('1');
  visible(false);
  expect(frames.size).toBe(0);
  advance(4000);
  visible(true);
  for (let i = 0; i < 8; i++) advance(100);
  advance(75);
  expect(Number(band())).toBeGreaterThan(0.5);
  expect(Number(band())).toBeLessThan(1);
  for (let i = 0; i < 8; i++) advance(100);
  advance(75);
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

it('plays without an observer, pauses while hidden and finishes each segment before Replay', () => {
  const { frames, advance } = browser();
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('contrast'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const view = render(<FigureStage scene={{ ...scene, duration: 0.2, segmentEnds: [0.5, 1] }}/>);
  expect(frames.size).toBe(1);
  advance(50);
  const hidden = vi.spyOn(document, 'hidden', 'get');
  function hide(value: boolean) {
    hidden.mockReturnValue(value);
    fireEvent(document, new Event('visibilitychange'));
  }
  hide(true);
  expect(frames.size).toBe(0);
  advance(5000);
  hide(false);
  advance(50);
  expect(view.queryByRole('button')).toBeNull();
  expect(view.container.querySelector('[data-layer="band"]')?.getAttribute('opacity')).toBe('1');
  advance(100);
  expect(view.getByRole('button').style.color).toBe('rgb(58, 58, 60)');
  expect(frames.size).toBe(0);
});

it('keeps ticks at one CSS pixel as the column resizes', () => {
  let width = 288;
  vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width));
  const view = render(<FigureFrame scene={scene} t={1}/>);
  const tick = view.container.querySelector('[data-layer="tick-1"]')!;
  const pixels = () => Number(tick.getAttribute('stroke-width')) * width / scene.aspect;
  expect(pixels()).toBeCloseTo(1);
  width = 343;
  fireEvent(window, new Event('resize'));
  expect(pixels()).toBeCloseTo(1);
  view.rerender(<FigureFrame scene={scene} t={1} strong/>);
  expect(pixels()).toBeCloseTo(1.4);
});

it('reuses static geometry across progress updates', () => {
  const ground = scene.layers[0];
  const shapes = vi.fn(() => ground.shapes);
  const drawing = { ...scene, layers: [{ ...ground, get shapes() { return shapes(); } }, ...scene.layers.slice(1)] };
  const view = render(<FigureFrame scene={drawing} t={0}/>);
  expect(shapes).toHaveBeenCalled();
  shapes.mockClear();
  view.rerender(<FigureFrame scene={drawing} t={0.5}/>);
  expect(shapes).not.toHaveBeenCalled();
});
