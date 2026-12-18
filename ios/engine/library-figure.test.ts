import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { waistHeight } from '../../packages/health-core/src/library/figures/waist-height';
import { bloodPressure } from '../../packages/health-core/src/library/figures/blood-pressure';
import { waistMeasure } from '../../packages/health-core/src/library/figures/waist-measure';
import { apob } from '../../packages/health-core/src/library/figures/apob';
import { contrastWeight, minimumStroke, miterLimit, palette } from '../../packages/health-core/src/library/figures/palette';
import { scenes } from '../../packages/health-core/src/library/figures/registry';
import { figureLabel, replayLabel } from '../../packages/health-core/src/library/figures/playback';
import { validateScene } from '../../packages/health-core/src/library/figures/scene';
import { libraryFigureJson } from './entry';
import { sentScenes } from './library';
import { OPTIONAL_DOORS } from './contract-optional-doors';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

it('US-77 AC37, AC38, AC39 the iPhone draws all four drawings from the shared scenes, served by an optional door, with no Swift copy', () => {
  for (const [id, scene] of [['waistMeasuring', waistMeasure], ['waistHeight', waistHeight], ['bloodPressureCuff', bloodPressure], ['apobParticles', apob]] as const) {
    const answer = JSON.parse(libraryFigureJson(id));
    expect(answer).toEqual(JSON.parse(JSON.stringify({ scene, palette, contrastWeight, minimumStroke, miterLimit })));
    expect(validateScene(answer.scene)).toBe(true);
  }
  expect(read('../HealthRoadmap/Library/FigurePlayback.swift')).not.toMatch(/BloodPressure|WaistMeasure|ApoB/);
  for (const id of ['later', '__proto__', 'constructor']) {
    expect(JSON.parse(libraryFigureJson(id)), id).toBeNull();
  }
  expect(OPTIONAL_DOORS.libraryFigureJson).toMatchObject({ optionalDoor: true, envelope: true });
  expect(OPTIONAL_DOORS.libraryFigureJson.args.map(([name]) => name)).toEqual(['id']);
});

it('US-77 AC37 every registered scene passes validateScene when the engine loads, so the door only looks up', () => {
  expect([...sentScenes.keys()]).toEqual([...scenes.keys()]);
  for (const id of scenes.keys()) expect(JSON.parse(libraryFigureJson(id)).scene, id).toEqual(JSON.parse(JSON.stringify(scenes.get(id))));
});

// Every colour, line weight and the miter limit come from the door's answer. The app's 4 is only for an engine before
// US-77 AC43, which leaves miterLimit out; it is the format's limit, the one the app always used.
it('US-77 AC36, AC39, AC43 the iPhone keeps no colour of its own and takes the miter limit from the door', () => {
  expect(existsSync(new URL('../HealthRoadmap/Library/FigureInk.swift', import.meta.url))).toBe(false);
  expect(JSON.parse(libraryFigureJson('waistHeight')).miterLimit).toBe(4);
  const swift = read('../HealthRoadmap/Library/SceneDrawing.swift');
  expect(swift).not.toContain('static let miterLimit');
  expect(swift).toContain('miterLimit = answer.miterLimit ?? ' + miterLimit);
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
