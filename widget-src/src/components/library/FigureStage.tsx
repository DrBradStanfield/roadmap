import { useLayoutEffect, useId, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { palette, contrastWeight, miterLimit, minimumStroke, type Ink } from '@roadmap/health-core/library/figures/palette';
import { canReplay, figureLabel, progress, replayLabel, transition, type FigurePlayback, type PlaybackEvent } from '@roadmap/health-core/library/figures/playback';
import { sample } from '@roadmap/health-core/library/figures/sample';
import type { Layer, Location, Phases, Scene, Segment, Shape } from '@roadmap/health-core/library/figures/scene';
import { arcCubics } from '@roadmap/health-core/library/figures/arc';
import { observeVisibility } from '../../lib/observe-visibility';
import { useMatchMedia } from '../../lib/useIsMobile';

function colours(mode: 'light' | 'strongLight') {
  return Object.fromEntries(Object.entries(palette).map(([key, values]) => ['--figure-' + key, values[mode]])) as CSSProperties;
}
const light = colours('light'), strongLight = colours('strongLight');
const colour = (key: Ink) => 'var(--figure-' + key + ')';

// A moment of the play: its progress and the scene's phases, so a track on a phase reads that phase's progress.
type Moment = { t: number; phases?: Phases };

function primitive(shape: Shape, now: Moment, key: number, trimmed = false) {
  const length = trimmed ? 1 : undefined;
  const { t, phases } = now;
  switch (shape.kind) {
    case 'ellipse': {
      const [cx, cy] = sample(shape.center, t, phases);
      return <ellipse key={key} cx={cx} cy={cy} rx={shape.rx} ry={shape.ry} pathLength={length}/>;
    }
    case 'line': {
      const [x1, y1] = sample(shape.from, t, phases), [x2, y2] = sample(shape.to, t, phases);
      return <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} pathLength={length}/>;
    }
    case 'path': return <path key={key} d={outline(shape, now)} pathLength={length}/>;
    case 'rect': {
      const [x0, y0] = sample(shape.from, t, phases), [x1, y1] = sample(shape.to, t, phases);
      const width = Math.abs(x1 - x0), height = Math.abs(y1 - y0), radius = Math.min(shape.radius, width / 2, height / 2);
      return width > 0 && height > 0 && <rect key={key} x={Math.min(x0, x1)} y={Math.min(y0, y1)} width={width} height={height}
        rx={radius} ry={radius} pathLength={length}/>;
    }
  }
}

function outline(shape: { start: Location; segments: Segment[]; closed: boolean }, { t, phases }: Moment) {
  const point = (p: Location) => sample(p, t, phases).join(' ');
  const parts = shape.segments.map(s => {
    switch (s.kind) {
      case 'line': return 'L' + point(s.to);
      case 'quad': return 'Q' + point(s.control) + ' ' + point(s.to);
      case 'cubic': return 'C' + point(s.first) + ' ' + point(s.second) + ' ' + point(s.to);
      case 'arc': {
        const { start, cubics } = arcCubics(sample(s.center, t, phases), s.rx, s.ry, sample(s.from, t, phases), sample(s.to, t, phases));
        return 'L' + start.join(' ') + cubics.map(c => 'C' + [c.first, c.second, c.to].map(p => p.join(' ')).join(' ')).join('');
      }
    }
  });
  return 'M' + point(shape.start) + parts.join('') + (shape.closed ? 'Z' : '');
}

function draw(layer: Layer, now: Moment, id: string, weight: number, floor: number) {
  const { name, shapes, fill, stroke, clip, transform } = layer;
  const { t, phases } = now;
  const gradient = typeof fill === 'object' ? fill : undefined;
  const trim = sample(stroke?.trim ?? 1, t, phases);
  const place = transform && 'translate(' + sample(transform.translate, t, phases).join(' ') + ') rotate(' + sample(transform.rotate, t, phases) + ')';
  return <g key={name} data-layer={name} opacity={sample(layer.opacity ?? 1, t, phases)} transform={place}
    clipPath={clip ? 'url(#' + id + '-clip)' : undefined}
    fill={typeof fill === 'string' ? colour(fill) : gradient ? 'url(#' + id + ')' : 'none'}
    stroke={stroke && trim ? colour(stroke.colour) : 'none'}
    strokeWidth={stroke && Math.max(floor, stroke.width) * weight} strokeLinecap={stroke?.round ? 'round' : 'butt'}
    strokeLinejoin={stroke?.round ? 'round' : 'miter'} strokeMiterlimit={stroke && !stroke.round ? miterLimit : undefined}
    strokeDasharray={trim < 1 ? trim + ' 1' : undefined}>
    {gradient && <linearGradient id={id} gradientUnits="userSpaceOnUse"
      x1={gradient.from[0]} y1={gradient.from[1]} x2={gradient.to[0]} y2={gradient.to[1]}>
      {gradient.stops.map(stop => <stop key={stop.at} offset={stop.at} stopColor={colour(stop.colour)}/>)}
    </linearGradient>}
    {clip && <clipPath id={id + '-clip'}>{primitive(clip, now, 0)}</clipPath>}
    {shapes.map((shape, i) => primitive(shape, now, i, trim < 1))}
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
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const layers = useMemo(() => {
    const floor = width ? minimumStroke * scene.aspect / width : 0;
    return scene.layers.map((layer, i) => {
      const render = (time: number) => draw(layer, { t: time, phases: scene.phases }, id + '-' + i, strong ? contrastWeight : 1, floor);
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

function Clock({ scene, state, send, visible, strong }: PlaybackProps & { visible: boolean; strong: boolean }) {
  const start = progress(state, scene.segmentEnds);
  const [time, setTime] = useState(start);
  const elapsed = useRef(0);
  useLayoutEffect(() => {
    elapsed.current = 0;
    setTime(start);
  }, [state, start]);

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

export function FigureStage({ scene }: { scene: Scene }) {
  const host = useRef<HTMLDivElement>(null);
  const reduced = useMatchMedia('(prefers-reduced-motion: reduce)');
  const strong = useMatchMedia('(prefers-contrast: more)');
  const [state, send] = useReducer((s: FigurePlayback, event: PlaybackEvent) =>
    transition(s, event, scene.segmentEnds.length), { kind: 'ready' });
  const [visible, setVisible] = useState(false);
  const watching = state.kind === 'ready' || state.kind === 'playing';

  useLayoutEffect(() => {
    if (!watching) return;
    return observeVisibility(host.current!, setVisible);
  }, [watching]);
  useLayoutEffect(() => {
    if (state.kind === 'ready' && (visible || reduced)) send({ kind: 'appeared', reduceMotion: reduced });
  }, [state, visible, reduced]);

  return <div className="hr-figure" ref={host}>
    <Clock scene={scene} state={state} send={send} visible={visible} strong={strong}/>
    {canReplay(state, reduced) &&
      <button type="button" aria-label={replayLabel} style={strong ? { color: palette.rule.strongLight } : undefined}
        onClick={() => send({ kind: 'replay' })}>
        <span aria-hidden="true">↺</span>
      </button>}
  </div>;
}
