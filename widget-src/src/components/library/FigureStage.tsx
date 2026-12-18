import { useEffect, useId, useReducer, useRef, useSyncExternalStore, type CSSProperties } from 'react';
import { palette, contrastWeight, type Ink } from '@roadmap/health-core/library/figures/palette';
import { canReplay, progress, replayLabel, transition } from '@roadmap/health-core/library/figures/playback';
import { sample } from '@roadmap/health-core/library/figures/sample';
import type { Layer, Location, Scene, Shape } from '@roadmap/health-core/library/figures/scene';

function media(query: string) {
  const matches = () => window.matchMedia?.(query).matches ?? false;
  function subscribe(update: () => void) {
    const list = window.matchMedia?.(query);
    list?.addEventListener('change', update);
    return () => list?.removeEventListener('change', update);
  }
  return () => useSyncExternalStore(subscribe, matches, () => false);
}
const useDark = media('(prefers-color-scheme: dark)');
const useStrong = media('(prefers-contrast: more)');
const useReduced = media('(prefers-reduced-motion: reduce)');

function colours(mode: keyof typeof palette.body) {
  return Object.fromEntries(Object.entries(palette).map(([key, values]) => ['--figure-' + key, values[mode]])) as CSSProperties;
}
const colour = (key: Ink) => 'var(--figure-' + key + ')';

function primitive(shape: Shape, t: number, key: number, trimmed = false) {
  const length = trimmed ? 1 : undefined;
  switch (shape.kind) {
    case 'ellipse': {
      const [cx, cy] = sample(shape.center, t);
      return <ellipse key={key} cx={cx} cy={cy} rx={sample(shape.rx, t)} ry={sample(shape.ry, t)} pathLength={length}/>;
    }
    case 'line': {
      const [x1, y1] = sample(shape.from, t), [x2, y2] = sample(shape.to, t);
      if (x1 === x2 && y1 === y2) return null;
      return <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} pathLength={length}/>;
    }
    case 'path': {
      const point = (p: Location) => sample(p, t).join(' ');
      const parts = shape.segments.map(s => {
        switch (s.kind) {
          case 'line': return 'L' + point(s.to);
          case 'quad': return 'Q' + point(s.control) + ' ' + point(s.to);
          case 'cubic': return 'C' + point(s.first) + ' ' + point(s.second) + ' ' + point(s.to);
        }
      });
      return <path key={key} d={'M' + point(shape.start) + parts.join('') + (shape.closed ? 'Z' : '')} pathLength={length}/>;
    }
  }
}

function draw(layer: Layer, t: number, id: string, weight: number) {
  const { name, shapes, fill, stroke, clip } = layer;
  const gradient = typeof fill === 'object' ? fill : undefined;
  const trim = sample(stroke?.trim ?? 1, t);
  return <g key={name} data-layer={name} opacity={sample(layer.opacity ?? 1, t)}
    clipPath={clip ? 'url(#' + id + '-clip)' : undefined}
    fill={typeof fill === 'string' ? colour(fill) : gradient ? 'url(#' + id + ')' : 'none'}
    stroke={stroke && trim ? colour(stroke.colour) : 'none'}
    strokeWidth={stroke && stroke.width * weight} strokeLinecap={stroke?.round ? 'round' : 'butt'}
    strokeDasharray={trim < 1 ? trim + ' 1' : undefined}>
    {gradient && <linearGradient id={id} gradientUnits="userSpaceOnUse"
      x1={gradient.from[0]} y1={gradient.from[1]} x2={gradient.to[0]} y2={gradient.to[1]}>
      {gradient.stops.map(stop => <stop key={stop.at} offset={stop.at} stopColor={colour(stop.colour)}/>)}
    </linearGradient>}
    {clip && <clipPath id={id + '-clip'}>{primitive(clip, t, 0)}</clipPath>}
    {shapes.map((shape, i) => primitive(shape, t, i, trim < 1))}
  </g>;
}

export function FigureFrame({ scene, t }: { scene: Scene; t: number }) {
  const id = useId();
  const dark = useDark(), strong = useStrong();
  const mode = strong ? (dark ? 'strongDark' : 'strongLight') : (dark ? 'dark' : 'light');
  return <svg role="img" aria-label={scene.accessibilityLabel} viewBox={'0 0 ' + scene.aspect + ' 1'}
    style={{ ...colours(mode), aspectRatio: String(scene.aspect) }}>
    <g aria-hidden="true">
      {scene.layers.map((layer, i) => draw(layer, t, id + '-' + i, strong ? contrastWeight : 1))}
    </g>
  </svg>;
}

export function FigureStage({ scene }: { scene: Scene }) {
  const host = useRef<HTMLDivElement>(null);
  const reduced = useReduced();
  const [state, send] = useReducer(transition, { kind: 'ready' });
  const run = state.kind === 'ready' ? 1 : state.kind === 'playing' ? state.run : 0;

  useEffect(() => {
    if (reduced || !window.IntersectionObserver) {
      send({ kind: 'reduceMotion' });
      return;
    }
    if (!run) return;
    let frame: number;
    const observer = new IntersectionObserver(entries => {
      cancelAnimationFrame(frame);
      if (!entries[entries.length - 1].isIntersecting) return;
      send({ kind: 'appeared', reduceMotion: false });
      let previous = performance.now();
      function tick(now: number) {
        const delta = Math.max(0, now - previous) / (scene.duration * 1000);
        previous = now;
        send({ kind: 'frame', run, delta, ends: scene.segmentEnds });
        frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
    });
    observer.observe(host.current!);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [scene, run, reduced]);

  return <div className="hr-figure" ref={host}>
    <FigureFrame scene={scene} t={reduced ? 1 : progress(state, scene.segmentEnds)}/>
    {!reduced && canReplay(state) && window.IntersectionObserver &&
      <button type="button" aria-label={replayLabel} onClick={() => send({ kind: 'replay' })}>
        <span aria-hidden="true">↺</span>
      </button>}
  </div>;
}
