// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { palette } from '@roadmap/health-core/library/figures/palette';
import { waistHeight as scene } from '@roadmap/health-core/library/figures/waist-height';
import { bloodPressure } from '@roadmap/health-core/library/figures/blood-pressure';
import { LIBRARY_PAGES } from '@roadmap/health-core/library/index';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import type { Command } from '@roadmap/health-core/library/figures/resolve';
import type { LibraryFigure } from '@roadmap/health-core/library/reading';
import { apob } from '@roadmap/health-core/library/figures/apob';
import { waistMeasure } from '@roadmap/health-core/library/figures/waist-measure';
import { tiesSteps } from '@roadmap/health-core/library/figures/playback';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FigureFrame } from './FigureStage';
import { LibraryReader } from './LibraryReader';
import { ReadingBlocks } from './ReadingBlocks';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  expect(view.getAllByRole('img')).toHaveLength(2);
  expect(view.getByText('What it is').parentElement?.lastElementChild?.querySelector('svg')).toBeTruthy();
  expect(view.getByText('Measuring your waist').nextElementSibling?.querySelector('[data-layer="tape-front"]')).toBeTruthy();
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
    expect(page.queryAllByRole('img').length, id).toBe(({ 'weight-waist': 2, 'blood-pressure': 1, 'cholesterol-apob': 1 } as Record<string, number>)[id] ?? 0);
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
  expect(layer('body').getAttribute('transform')).toBe('matrix(1 0 0 1 0 -0.03)');
  expect(layer('hand').getAttribute('opacity')).toBe('0');
  view.rerender(<FigureFrame scene={bloodPressure} t={1}/>);
  expect(layer('bars').querySelectorAll('rect')).toHaveLength(3);
  expect(layer('bars').querySelector('rect')!.getAttribute('rx')).toBe('0.007');
  expect(layer('body').getAttribute('transform')).toBe('matrix(1 0 0 1 0 0)');
  expect(layer('hand').getAttribute('transform')).toMatch(/^matrix\(1 -?[0-9.e-]+ -?[0-9.e-]+ 1 1\.38 0\.2\)$/);
  expect(layer('cuff').getAttribute('transform')).toMatch(/^matrix\(0\.778\d* 0\.627\d* -0\.627\d* 0\.778\d* 0\.4891 0\.3575\)$/);
  expect(layer('cuff').getAttribute('fill')).toMatch(/^url\(#figure-/);
  // The wedge, all the way round: a line to twelve o'clock, then four quarter arcs back to it.
  const wedge = layer('sweep').querySelector('path')!.getAttribute('d')!;
  expect(wedge).toMatch(/^M1\.38 0\.2L1\.38 0\.148\d*C/);
  expect(wedge.match(/C/g)).toHaveLength(4);
  expect(wedge).toMatch(/ 1\.38 0\.148\d*Z$/);
});

it('US-77 AC39 draws a radial gradient with a stop\'s opacity, scales a layer, and draws nothing of a flattened one', () => {
  const view = render(<FigureFrame scene={apob} t={1}/>);
  const layer = (name: string) => view.container.querySelector('[data-layer="' + name + '"]')!;
  const hdl = layer('particle-3').querySelector('radialGradient')!;
  expect(layer('particle-3').getAttribute('fill')).toBe('url(#' + hdl.id + ')');
  expect([...hdl.attributes].filter(a => ['cx', 'cy', 'r'].includes(a.name)).map(a => Number(a.value))).toEqual([-0.0084, -0.0084, 0.0392]);
  expect([...hdl.querySelectorAll('stop')].map(s => s.getAttribute('stop-opacity'))).toEqual([null, '0.6']);
  expect(layer('mark-0').getAttribute('transform')).toMatch(/^matrix\(0\.78\d* 0\.62\d* -0\.62\d* 0\.78\d* /);
  view.rerender(<FigureFrame scene={apob} t={0}/>);
  expect(layer('mark-0').getAttribute('transform')).toMatch(/^matrix\(0 0 -?0 0 /);
  view.rerender(<FigureFrame scene={waistMeasure} t={0.83}/>);
  const across = Number(layer('tape-front').getAttribute('transform')!.match(/^matrix\(([0-9.]+) 0 -?0 1 /)![1]);
  expect(across).toBeGreaterThan(1);
  expect(layer('tape-ticks').querySelectorAll('line')).toHaveLength(17);
  expect(layer('tape-ticks').getAttribute('clip-path')).toMatch(/^url\(#figure-/);
});

// US-77 AC38: what the web draws is the shared command table (figure-command-cases.json), which the iPhone's resolver
// also gives: each layer's opacity, transform, stroke width and dashes, and every shape's numbers, 343 points wide.
it('US-77 AC38 draws each layer as the shared command table resolves it', () => {
  const table: { width: number; cases: { figure: LibraryFigure; t: number; weight: number; commands: Command[] }[] } =
    JSON.parse(readFileSync(join(__dirname, '../../../../packages/health-core/src/__fixtures__/figure-command-cases.json'), 'utf8'));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: table.width } as DOMRect);
  const numbers = (text: string | null) => (text ?? '').match(/-?[0-9.]+(e-?[0-9]+)?/g)?.map(Number) ?? [];
  const close = (a: number[], b: number[]) => {
    expect(a).toHaveLength(b.length);
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));
  };
  expect(table.cases).toHaveLength(scenes.size * 10);
  for (const { figure, t, weight, commands } of table.cases) {
    const view = render(<FigureFrame scene={scenes.get(figure)!} t={t} strong={weight > 1}/>);
    for (const command of commands) {
      const g = view.container.querySelector('[data-layer="' + command.name + '"]')!;
      expect(Number(g.getAttribute('opacity'))).toBeCloseTo(command.opacity, 9);
      close(numbers(g.getAttribute('transform')), command.matrix ?? []);
      close(numbers(g.getAttribute('stroke-width')), command.stroke ? [command.stroke.width] : []);
      expect(g.getAttribute('stroke-dasharray')).toBe(command.trim < 1 ? command.trim + ' 1' : null);
      close(numbers(g.querySelector('clipPath path')?.getAttribute('d') ?? null), command.clip?.flatMap(([, ...n]) => n) ?? []);
      const drawn = [...g.children].filter(e => !['linearGradient', 'radialGradient', 'clipPath'].includes(e.tagName));
      expect(drawn).toHaveLength(command.shapes.length);
      command.shapes.forEach((shape, i) => {
        const e = drawn[i], attrs = (...names: string[]) => names.map(n => Number(e.getAttribute(n)));
        switch (shape.kind) {
          case 'path': return close(numbers(e.getAttribute('d')), shape.elements.flatMap(([, ...n]) => n));
          case 'ellipse': return close(attrs('cx', 'cy', 'rx', 'ry'), [...shape.center, shape.rx, shape.ry]);
          case 'line': return close(attrs('x1', 'y1', 'x2', 'y2'), [...shape.from, ...shape.to]);
          case 'rect': return close(attrs('x', 'y', 'width', 'height', 'rx', 'ry'), [...shape.origin, ...shape.size, shape.radius, shape.radius]);
        }
      });
    }
    view.unmount();
  }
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

function SingleFigure() {
  return <ReadingBlocks sections={[{ heading: 'Test', figure: 'waistHeight', figurePlace: 'leads', pieces: [] }]}/>;
}

// The steps as health-core's answer gives them: tiesFigure says whether they go with the play (US-77 AC43).
function measuring(count = 3, sent: boolean | 'omitted' = tiesSteps(waistMeasure.segmentEnds, count)) {
  const tiesFigure = sent === 'omitted' ? undefined : sent;
  const items = ['First', 'Second', 'Third'].slice(0, count).map(text => ({ text, whole: text }));
  return render(<ReadingBlocks sections={[{ heading: 'Test', figure: 'waistMeasuring', figurePlace: 'leads',
    pieces: [{ kind: 'list', layout: 'steps', ordered: true, items, tiesFigure }] }]}/>);
}

it.each([false, 'omitted'] as const)('US-77 AC43 the answer decides: three steps sent with tiesFigure %s are plain text', tiesFigure => {
  browser();
  const view = measuring(3, tiesFigure);
  expect(view.getByText('First')).toBeTruthy();
  expect(view.queryByRole('button', { name: 'First' })).toBeNull();
});

it('US-77 AC40 marks each playing segment without pressing the step', () => {
  const { visible, advance } = browser();
  const view = measuring();
  const buttons = view.getAllByRole('button', { name: /First|Second|Third/ });
  expect(buttons).toHaveLength(3);
  visible(true);
  for (const [i, frames] of [15, 21, 14].entries()) {
    expect(view.getByRole('button', { current: 'step' })).toBe(buttons[i]);
    expect(buttons[i].getAttribute('aria-pressed')).toBe('false');
    for (let frame = 0; frame < frames; frame++) advance(100);
  }
  expect(view.queryByRole('button', { current: 'step' })).toBeNull();
  fireEvent.click(buttons[1]);
  expect(view.getByRole('button', { pressed: true })).toBe(buttons[1]);
  fireEvent.click(view.getByRole('button', { name: 'Illustration, Pause the animation' }));
  expect(view.getByRole('button', { current: 'step' })).toBe(buttons[0]);
});

it('US-77 AC36 a step tapped before the drawing is on screen is marked and waits there; a second tap plays nothing unseen', () => {
  const { frames, visible } = browser();
  const view = measuring();
  const second = view.getByRole('button', { name: /Second/ });
  fireEvent.click(second);
  expect(second.getAttribute('aria-pressed')).toBe('true');
  visible(true);
  expect(second.getAttribute('aria-pressed')).toBe('true');
  expect(frames.size).toBe(0);
  visible(false);
  fireEvent.click(second);
  expect(frames.size).toBe(0);
  expect(view.queryByRole('button', { current: 'step' })).toBeNull();
  visible(true);
  expect(view.getByRole('button', { current: 'step' }).textContent).toContain('First');
});

it('US-77 AC40 reduced motion settles and a step toggles its frame without playing', () => {
  const { frames } = browser();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const view = measuring();
  const svg = view.getByRole('img');
  const tape = (root: Element) => root.querySelector('[data-layer="tape-front"] path')!.getAttribute('d');
  const expected = render(<FigureFrame scene={waistMeasure} t={1}/>);
  const finished = tape(expected.container);
  expect(tape(svg)).toBe(finished);
  expect(view.queryByRole('button', { name: 'Illustration, Pause the animation' })).toBeNull();
  const first = view.getByRole('button', { name: 'First' });
  fireEvent.click(first);
  expect(view.getByRole('button', { current: 'step' })).toBe(first);
  expect(first.getAttribute('aria-pressed')).toBe('true');
  expected.rerender(<FigureFrame scene={waistMeasure} t={waistMeasure.segmentEnds[0]}/>);
  expect(tape(svg)).toBe(tape(expected.container));
  expect(tape(svg)).not.toBe(finished);
  fireEvent.click(first);
  expect(tape(svg)).toBe(finished);
  expect(first.hasAttribute('aria-current')).toBe(false);
  expect(first.getAttribute('aria-pressed')).toBe('false');
  expect(frames.size).toBe(0);
});

it('US-77 AC40 leaves steps without buttons when the counts differ', () => {
  const view = measuring(2);
  expect(view.getByRole('list').tagName).toBe('OL');
  expect(view.getAllByRole('listitem')).toHaveLength(2);
  expect(view.getByRole('list').querySelector('button')).toBeNull();
});

it('US-77 AC36 loops only while visible and stops on press', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { frames, visible, advance, disconnect } = browser();
  const view = render(<SingleFigure/>);
  const button = view.getByRole('button', { name: 'Illustration, Pause the animation' });
  const band = () => view.container.querySelector('[data-layer="band"]')?.getAttribute('opacity');
  const finish = () => { for (let i = 0; i < 36; i++) advance(100); };
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  expect(frames.size).toBe(0);
  visible(true);
  advance(4000);
  expect(Number(band())).toBeLessThan(1);
  visible(false);
  expect(frames.size).toBe(0);
  expect(band()).toBe('0.5');
  visible(true);
  expect(band()).toBe('0');
  finish();
  expect(frames.size).toBe(0);
  const hidden = vi.spyOn(document, 'hidden', 'get');
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  wait(3000);
  expect(band()).toBe('0.5');
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  wait(1999);
  expect(frames.size).toBe(0);
  wait(1);
  expect(band()).toBe('0');
  expect(frames.size).toBe(1);
  advance(100);
  expect(band()).not.toBe('0.5');
  fireEvent.click(button);
  expect(band()).toBe('0.5');
  expect(button.getAttribute('aria-pressed')).toBe('true');
  visible(false);
  visible(true);
  wait(3000);
  expect(frames.size).toBe(0);
  fireEvent.click(button);
  expect(band()).toBe('0');
  finish();
  visible(false);
  wait(3000);
  expect(frames.size).toBe(0);
  expect(disconnect).not.toHaveBeenCalled();
  view.unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});

it.each(['light', 'strongLight'] as const)('uses the tool’s %s palette on a dark system', mode => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' ||
      (mode === 'strongLight' && query === '(prefers-contrast: more)'),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const view = render(<div className="health-tool"><div className="hr-library">
    <SingleFigure/>
  </div></div>);
  const style = getComputedStyle(view.getByRole('img'));
  for (const [key, values] of Object.entries(palette)) {
    expect(style.getPropertyValue('--figure-' + key)).toBe(values[mode]);
  }
});

it('shows the last frame immediately under reduced motion with increased contrast', () => {
  const { frames } = browser();
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const view = render(<SingleFigure/>);
  const svg = view.getByRole('img');
  expect(svg.style.getPropertyValue('--figure-edge')).toBe(palette.edge.strongLight);
  expect(Number(svg.querySelector('[data-layer="outline"]')?.getAttribute('stroke-width'))).toBeCloseTo(0.0112, 6);
  expect(svg.querySelector('[data-layer="tape"] path')?.getAttribute('d')).toMatch(/^M1.04 0.5L/);
  expect(view.queryByRole('button')).toBeNull();
  expect(frames.size).toBe(0);
});

it('plays without an observer, pauses while hidden and finishes each segment before resting', () => {
  const { frames, advance } = browser();
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('contrast'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.spyOn(scenes, 'get').mockReturnValue({ ...scene, duration: 0.2, segmentEnds: [0.5, 1] });
  const view = render(<SingleFigure/>);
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
  expect(view.getByRole('button', { pressed: false })).toBeTruthy();
  expect(view.container.querySelector('[data-layer="band"]')?.getAttribute('opacity')).toBe('1');
  advance(100);
  expect(view.container.querySelector('[data-layer="band"]')?.getAttribute('opacity')).toBe('0.5');
  expect(frames.size).toBe(0);
});

it('keeps ticks at one CSS pixel as the column resizes', () => {
  let width = 0;
  let resize: () => void;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { resize = cb; }
    observe() {}
    disconnect = disconnect;
  });
  vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width));
  const view = render(<FigureFrame scene={scene} t={1}/>);
  const tick = view.container.querySelector('[data-layer="tick-1"]')!;
  const pixels = () => Number(tick.getAttribute('stroke-width')) * width / scene.aspect;
  width = 288;
  act(() => resize());
  expect(pixels()).toBeCloseTo(1);
  width = 343;
  act(() => resize());
  expect(pixels()).toBeCloseTo(1);
  view.rerender(<FigureFrame scene={scene} t={1} strong/>);
  expect(pixels()).toBeCloseTo(1.4);
  view.unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});

it('keeps ticks at one CSS pixel on a window resize where ResizeObserver is missing', () => {
  let width = 288;
  vi.stubGlobal('ResizeObserver', undefined);
  vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width));
  const removed = vi.spyOn(window, 'removeEventListener');
  const view = render(<FigureFrame scene={scene} t={1}/>);
  const tick = view.container.querySelector('[data-layer="tick-1"]')!;
  const pixels = () => Number(tick.getAttribute('stroke-width')) * width / scene.aspect;
  expect(pixels()).toBeCloseTo(1);
  width = 343;
  act(() => { window.dispatchEvent(new Event('resize')); });
  expect(pixels()).toBeCloseTo(1);
  view.unmount();
  expect(removed).toHaveBeenCalledWith('resize', expect.any(Function));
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
