import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { waistHeight } from '../../packages/health-core/src/library/figures/waist-height';
import { contrastWeight, minimumStroke, palette } from '../../packages/health-core/src/library/figures/palette';
import { figureLabel, replayLabel } from '../../packages/health-core/src/library/figures/playback';
import { sample } from '../../packages/health-core/src/library/figures/sample';
import type { Fraction, Location } from '../../packages/health-core/src/library/figures/scene';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const ink = read('../HealthRoadmap/Library/FigureInk.swift');

it('US-77 AC36 waist-height geometry and timing match the native drawing', () => {
  const swift = read('../HealthRoadmap/Library/WaistHeightFigure.swift');
  const constants = Object.fromEntries([...swift.matchAll(/static let (\w+) = ([\d.]+)/g)]
    .map(([, key, value]) => [key, Number(value)]));
  expect(waistHeight.duration).toBe(constants.duration);
  expect(waistHeight.segmentEnds).toEqual(JSON.parse(swift.match(/static let segmentEnds = (\[.*?\])/)![1]));
  expect(waistHeight.aspect).toBe(Number(ink.match(/static let aspect: CGFloat = ([\d.]+)/)?.[1]));

  const layer = (name: string) => waistHeight.layers.find(l => l.name === name)!;
  const guide = layer('guide').shapes[0], band = layer('band').shapes[0];
  const split = layer('half').shapes[0], tape = layer('tape').shapes[0];
  if (guide.kind !== 'line' || band.kind !== 'path' || split.kind !== 'line' || tape.kind !== 'path') {
    throw new Error('Unexpected waist-height shapes');
  }
  expect(sample(guide.from, 0)).toEqual([constants.figureX, constants.top]);
  expect(sample(tape.start, 0)).toEqual([constants.tapeX, constants.ground]);
  expect(sample(tape.segments[0].to, 0)[0]).toBe(constants.tapeX + constants.tapeWidth);
  expect(sample(band.start, 0)[1] + 0.012).toBeCloseTo(constants.waist, 12);

  function times(track: Fraction | Location) {
    if (typeof track === 'number' || Array.isArray(track)) throw new Error('Expected a track');
    expect(track.easing).toBe('smooth');
    return track.frames.map(frame => frame.at);
  }
  const intervals = Object.fromEntries([...swift.matchAll(/(\w+): ease\(t, ([\d.]+), ([\d.]+)\)/g)]
    .map(([, key, start, end]) => [key, [Number(start), Number(end)]]));
  expect(times(layer('band').opacity!)).toEqual([...intervals.band, ...intervals.tape]);
  expect(times(layer('guide').opacity!)).toEqual(intervals.bracket);
  expect(times(layer('bracket').stroke!.trim!)).toEqual(intervals.bracket);
  expect(times(split.to)).toEqual(intervals.split);
  expect(times(tape.start)).toEqual(intervals.tape);
});

it('US-77 AC36 matches every FigureInk colour and line weight', () => {
  const [dark, light] = ink.split('if scheme == .dark {')[1].split('} else {');
  function colours(source: string, strong: boolean) {
    return Object.fromEntries([...source.matchAll(/(\w+) = rgb\((?:strong \? 0x(\w+) : )?0x(\w+)\)/g)]
      .map(([, key, increased, normal]) => [key, '#' + (strong && increased ? increased : normal)]));
  }
  for (const mode of ['light', 'dark', 'strongLight', 'strongDark'] as const) {
    const source = mode.toLowerCase().endsWith('dark') ? dark : light;
    expect(Object.fromEntries(Object.entries(palette).map(([key, values]) => [key, values[mode]])))
      .toEqual(colours(source, mode.startsWith('strong')));
  }
  expect(ink).toContain('weight = strong ? ' + contrastWeight + ' : 1');
  expect(ink).toContain('max(' + minimumStroke + ', width * scale) * ink.weight');
});

it('US-77 AC36 LibraryFigureTests names and exercises the same playback cases in order', () => {
  const swift = read('../HealthRoadmapTests/LibraryFigureTests.swift');
  type Case = { kind: string } & Record<string, string | number | boolean>;
  type Row = { state: Case; event: Case; expected: Case; name: string; segments: number };
  const rows: Row[] = JSON.parse(read('../../packages/health-core/src/library/figures/playback-cases.json'));
  function literal({ kind, ...args }: Case) {
    const fields = Object.entries(args).map(([key, value]) => key + ': ' + value);
    return '.' + kind + (fields.length ? '(' + fields.join(', ') + ')' : '');
  }
  const single = rows.pop()!;
  const table = swift.split('let rows: [(P, P.Event, P, String)] = [')[1].split(']')[0];
  expect(table.trim().split('\n').map(line => line.trim())).toEqual(rows.map(row =>
    `(${literal(row.state)}, ${literal(row.event)}, ${literal(row.expected)}, "${row.name}"),`));
  expect(new Set(rows.map(row => row.segments))).toEqual(new Set([3]));
  expect(swift).toContain('P.transition(state, event, segments: 3), expected, why');
  expect(swift).toContain(`XCTAssertEqual(P.transition(${literal(single.state)}, ${literal(single.event)}, segments: ${single.segments}), ${literal(single.expected)})`);
});

it('US-77 AC36 the figure and Replay carry the same accessible names on both clients', () => {
  const swift = read('../HealthRoadmap/Library/FigurePlayback.swift');
  expect(swift).toContain('.accessibilityLabel("' + figureLabel + '")');
  expect(swift).toContain('.accessibilityLabel("' + replayLabel + '")');
});
