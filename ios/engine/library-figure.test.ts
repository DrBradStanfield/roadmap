import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { waistHeight } from '../../packages/health-core/src/library/figures/waist-height';
import { bloodPressure } from '../../packages/health-core/src/library/figures/blood-pressure';
import { contrastWeight, minimumStroke, miterLimit, palette } from '../../packages/health-core/src/library/figures/palette';
import { scenes } from '../../packages/health-core/src/library/figures/registry';
import { figureLabel, replayLabel } from '../../packages/health-core/src/library/figures/playback';
import { validateScene } from '../../packages/health-core/src/library/figures/scene';
import { libraryFigureJson } from './entry';
import { sentScenes } from './library';
import { OPTIONAL_DOORS } from './contract-optional-doors';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const ink = read('../HealthRoadmap/Library/FigureInk.swift');

it('US-77 AC37, AC38 the iPhone draws waist to height and blood pressure from the shared scenes, served by an optional door, with no Swift copy', () => {
  for (const [id, scene] of [['waistHeight', waistHeight], ['bloodPressureCuff', bloodPressure]] as const) {
    const answer = JSON.parse(libraryFigureJson(id));
    expect(answer).toEqual(JSON.parse(JSON.stringify({ scene, palette, contrastWeight, minimumStroke })));
    expect(validateScene(answer.scene)).toBe(true);
  }
  expect(read('../HealthRoadmap/Library/FigurePlayback.swift')).not.toMatch(/BloodPressure/);
  for (const id of ['waistMeasuring', 'apobParticles', 'later', '__proto__', 'constructor']) {
    expect(JSON.parse(libraryFigureJson(id)), id).toBeNull();
  }
  expect(OPTIONAL_DOORS.libraryFigureJson).toMatchObject({ optionalDoor: true, envelope: true });
  expect(OPTIONAL_DOORS.libraryFigureJson.args.map(([name]) => name)).toEqual(['id']);
});

it('US-77 AC37 every registered scene passes validateScene when the engine loads, so the door only looks up', () => {
  expect([...sentScenes.keys()]).toEqual([...scenes.keys()]);
  for (const id of scenes.keys()) expect(JSON.parse(libraryFigureJson(id)).scene, id).toEqual(JSON.parse(JSON.stringify(scenes.get(id))));
});

// FigureInk keeps only the colours the drawings still in Swift use (US-77 AC38); each is the palette's.
it('US-77 AC36 matches every FigureInk colour and line weight', () => {
  const [dark, light] = ink.split('if scheme == .dark {')[1].split('} else {');
  function colours(source: string, strong: boolean) {
    return Object.fromEntries([...source.matchAll(/(\w+) = rgb\((?:strong \? 0x(\w+) : )?0x(\w+)\)/g)]
      .map(([, key, increased, normal]) => [key, '#' + (strong && increased ? increased : normal)]));
  }
  for (const mode of ['light', 'dark', 'strongLight', 'strongDark'] as const) {
    const source = mode.toLowerCase().endsWith('dark') ? dark : light;
    const swift = colours(source, mode.startsWith('strong'));
    expect(Object.keys(swift).length).toBeGreaterThan(10);
    expect(swift).toEqual(Object.fromEntries(Object.keys(swift).map(key => [key, palette[key as keyof typeof palette]?.[mode]])));
  }
  expect(ink).toContain('weight = strong ? ' + contrastWeight + ' : 1');
  // The Swift drawings' thinnest line and the scene renderer's miter limit, as the format states them.
  expect(ink).toContain('line(width, minimum: ' + minimumStroke + ', weight: ink.weight)');
  expect(read('../HealthRoadmap/Library/SceneDrawing.swift')).toContain('static let miterLimit: CGFloat = ' + miterLimit);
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
