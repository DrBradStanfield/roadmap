import { useLayoutEffect, useId, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { palette, contrastWeight, miterLimit, minimumStroke, type Ink } from '@roadmap/health-core/library/figures/palette';
import { figureLabel, markedStep, pauseLabel, progress, restMs, transition, type FigurePlayback, type PlaybackEvent } from '@roadmap/health-core/library/figures/playback';
import { resolve, type Command, type Drawn, type Element } from '@roadmap/health-core/library/figures/resolve';
import type { Gradient, Scene } from '@roadmap/health-core/library/figures/scene';
import { observeVisibility } from '../../lib/observe-visibility';
import { useMatchMedia } from '../../lib/useIsMobile';
import type { StepControls } from './ReadingText';

function colours(mode: 'light' | 'strongLight') {
  return Object.fromEntries(Object.entries(palette).map(([key, values]) => ['--figure-' + key, values[mode]])) as CSSProperties;
}
const light = colours('light'), strongLight = colours('strongLight');
const colour = (key: Ink) => 'var(--figure-' + key + ')';

const d = (elements: Element[]) => elements.map(([op, ...n]) => op + n.join(' ')).join('');

function primitive(shape: Drawn, key: number, trimmed = false) {
  const length = trimmed ? 1 : undefined;
  switch (shape.kind) {
    case 'ellipse': return <ellipse key={key} cx={shape.center[0]} cy={shape.center[1]} rx={shape.rx} ry={shape.ry} pathLength={length}/>;
    case 'line': return <line key={key} x1={shape.from[0]} y1={shape.from[1]} x2={shape.to[0]} y2={shape.to[1]} pathLength={length}/>;
    case 'path': return <path key={key} d={d(shape.elements)} pathLength={length}/>;
    case 'rect': return <rect key={key} x={shape.origin[0]} y={shape.origin[1]} width={shape.size[0]} height={shape.size[1]}
      rx={shape.radius} ry={shape.radius} pathLength={length}/>;
  }
}

function paint(gradient: Gradient, id: string) {
  const stops = gradient.stops.map(stop => <stop key={stop.at} offset={stop.at} stopColor={colour(stop.colour)} stopOpacity={stop.opacity}/>);
  return gradient.kind === 'linear'
    ? <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={gradient.from[0]} y1={gradient.from[1]} x2={gradient.to[0]} y2={gradient.to[1]}>{stops}</linearGradient>
    : <radialGradient id={id} gradientUnits="userSpaceOnUse" cx={gradient.center[0]} cy={gradient.center[1]} r={gradient.radius}>{stops}</radialGradient>;
}

// One resolved layer as SVG: a group under its opacity, transform and clip, each shape filled then stroked.
function draw({ name, opacity, matrix, clip, shapes, fill, stroke, trim }: Command, id: string) {
  const gradient = typeof fill === 'object' ? fill : undefined;
  return <g key={name} data-layer={name} opacity={opacity} transform={matrix && 'matrix(' + matrix.join(' ') + ')'}
    clipPath={clip ? 'url(#' + id + '-clip)' : undefined}
    fill={typeof fill === 'string' ? colour(fill) : gradient ? 'url(#' + id + ')' : 'none'}
    stroke={stroke ? colour(stroke.colour) : 'none'}
    strokeWidth={stroke?.width} strokeLinecap={stroke && (stroke.round ? 'round' : 'butt')}
    strokeLinejoin={stroke && (stroke.round ? 'round' : 'miter')} strokeMiterlimit={stroke && !stroke.round ? miterLimit : undefined}
    strokeDasharray={trim < 1 ? trim + ' 1' : undefined}>
    {gradient && paint(gradient, id)}
    {clip && <clipPath id={id + '-clip'}><path d={d(clip)}/></clipPath>}
    {shapes.map((shape, i) => primitive(shape, i, trim < 1))}
  </g>;
}

function hasFrames(value: unknown): boolean {
  return !!value && typeof value === 'object' && ('frames' in value || Object.values(value).some(hasFrames));
}

export function FigureFrame({ scene, t, strong = false }: { scene: Scene; t: number; strong?: boolean }) {
  const id = 'figure-' + useId().replace(/:/g, '');
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = svg.current!;
    const measure = () => setWidth(element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const layers = useMemo(() => {
    const floor = width ? minimumStroke * scene.aspect / width : 0;
    return scene.layers.map((layer, i) => {
      const render = (time: number) => draw(resolve(layer, time, scene.phases, floor, strong ? contrastWeight : 1), id + '-' + i);
      return hasFrames(layer) ? render : render(0);
    });
  }, [scene, id, strong, width]);

  return <svg ref={svg} role="img" aria-label={figureLabel} viewBox={'0 0 ' + scene.aspect + ' 1'}
    style={{ ...(strong ? strongLight : light), aspectRatio: String(scene.aspect) }}>
    <g aria-hidden="true">
      {layers.map(layer => typeof layer === 'function' ? layer(t) : layer)}
    </g>
  </svg>;
}

type PlaybackProps = { scene: Scene; state: FigurePlayback; send: (event: PlaybackEvent) => void };

function Clock({ scene, state, send, visible, strong, reduced }: PlaybackProps & { visible: boolean; strong: boolean; reduced: boolean }) {
  const start = progress(state, scene.segmentEnds);
  const [time, setTime] = useState(start);
  const elapsed = useRef(0);
  useLayoutEffect(() => {
    elapsed.current = 0;
    if (reduced || state.kind !== 'paused') setTime(start);
  }, [state, start, reduced]);

  useLayoutEffect(() => {
    if (!visible || state.kind !== 'playing') return;
    const { run, segment } = state;
    const end = scene.segmentEnds[segment];
    const duration = scene.duration * 1000;
    let frame: number, previous: number;
    function tick(now: number) {
      elapsed.current += Math.min(100, Math.max(0, now - previous));
      previous = now;
      const t = start + elapsed.current / duration;
      if (t >= end) {
        send({ kind: 'finished', run, segment });
        return;
      }
      setTime(t);
      frame = requestAnimationFrame(tick);
    }
    function resume() {
      cancelAnimationFrame(frame);
      if (document.hidden) return;
      previous = performance.now();
      frame = requestAnimationFrame(tick);
    }
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => {
      document.removeEventListener('visibilitychange', resume);
      cancelAnimationFrame(frame);
    };
  }, [visible, state, scene, start, send]);

  return <FigureFrame scene={scene} t={time} strong={strong}/>;
}

export function useFigurePlayer(scene: Scene | undefined) {
  const [state, send] = useReducer((s: FigurePlayback, event: PlaybackEvent) =>
    transition(s, event, scene?.segmentEnds.length ?? 0), { kind: 'ready' });
  const reduced = useMatchMedia('(prefers-reduced-motion: reduce)');
  const controls: StepControls = {
    marked: markedStep(state), shown: state.kind === 'showing' ? state.step : undefined,
    tap: step => send({ kind: 'tapped', step, reduceMotion: reduced }),
  };
  return { stage: scene && <FigureStage scene={scene} state={state} send={send} reduced={reduced}/>, controls: scene && controls };
}

function FigureStage({ scene, state, send, reduced }: PlaybackProps & { reduced: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const strong = useMatchMedia('(prefers-contrast: more)');
  const [visible, setVisible] = useState(false);

  useLayoutEffect(() => observeVisibility(host.current!, setVisible), []);
  useLayoutEffect(() => {
    if (!visible || reduced) send({ kind: 'left' });
    if (visible || reduced) send({ kind: 'appeared', reduceMotion: reduced });
  }, [visible, reduced, send, state.kind]);

  useLayoutEffect(() => {
    if (!visible || reduced || state.kind !== 'resting') return;
    let timer: number;
    function schedule() {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => send({ kind: 'rested', run }), restMs);
    }
    const { run } = state;
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      document.removeEventListener('visibilitychange', schedule);
      window.clearTimeout(timer);
    };
  }, [state, send, visible, reduced]);

  const run = state.kind === 'ready' ? 1 : state.run;
  const step = state.kind === 'showing' ? state.step : undefined;
  useLayoutEffect(() => {
    if (!reduced) host.current?.querySelector('svg')?.animate?.({ opacity: [0, 1] }, 300);
  }, [run, step, reduced]);

  const drawing = <Clock scene={scene} state={state} send={send} visible={visible && !reduced} reduced={reduced} strong={strong}/>;
  return <div className="hr-figure" ref={host}>
    {reduced ? drawing :
      <button type="button" aria-label={`${figureLabel}, ${pauseLabel}`} aria-pressed={state.kind === 'paused'}
        onClick={() => send({ kind: 'pressed' })}>{drawing}</button>}
  </div>;
}
