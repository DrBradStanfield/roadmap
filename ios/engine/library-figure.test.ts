import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { waistHeight } from '../../packages/health-core/src/library/figures/waist-height';
import { contrastWeight, minimumStroke, palette } from '../../packages/health-core/src/library/figures/palette';
import { figureLabel, replayLabel } from '../../packages/health-core/src/library/figures/playback';
import { validateScene } from '../../packages/health-core/src/library/figures/scene';
import { libraryFigureJson } from './entry';
import { OPTIONAL_DOORS } from './contract-optional-doors';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const ink = read('../HealthRoadmap/Library/FigureInk.swift');

it('US-77 AC37 the iPhone draws waist to height from the shared scene, served by an optional door, with no Swift copy', () => {
  const answer = JSON.parse(libraryFigureJson('waistHeight'));
  expect(answer).toEqual(JSON.parse(JSON.stringify({ scene: waistHeight, palette, contrastWeight, minimumStroke })));
  expect(validateScene(answer.scene)).toBe(true);
  for (const id of ['waistMeasuring', 'bloodPressureCuff', 'apobParticles', 'later', '__proto__', 'constructor']) {
    expect(JSON.parse(libraryFigureJson(id)), id).toBeNull();
  }
  expect(OPTIONAL_DOORS.libraryFigureJson).toMatchObject({ optionalDoor: true, envelope: true });
  expect(OPTIONAL_DOORS.libraryFigureJson.args.map(([name]) => name)).toEqual(['id']);
  // The Swift geometry is gone: the drawing comes from the scene alone.
  expect(existsSync(new URL('../HealthRoadmap/Library/WaistHeightFigure.swift', import.meta.url))).toBe(false);
  const swift = read('../HealthRoadmap/Library/FigurePlayback.swift');
  expect(swift).toContain('case .scene(let art): SceneDrawing(art: art, t: t)');
  expect(swift).toContain('case .waistHeight, .unknown: return nil');
  // The shared sample table is in the iPhone test bundle's copy rule (US-71 AC14).
  expect(existsSync(new URL('../../packages/health-core/src/__fixtures__/figure-sample-cases.json', import.meta.url))).toBe(true);
  expect(read('../HealthRoadmapTests/LibraryFigureTests.swift')).toContain('forResource: "figure-sample-cases"');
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
