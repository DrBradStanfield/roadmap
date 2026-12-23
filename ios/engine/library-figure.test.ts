import { readCode } from '../../tests/source-code.mjs';
import { existsSync } from 'node:fs';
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

const read = (path: string) => readCode(new URL(path, import.meta.url));

it('US-77 AC37, AC38, AC39 the iPhone draws all four drawings from the shared scenes, served by an optional door, with no Swift copy', () => {
  for (const [id, scene] of [['waistMeasuring', waistMeasure], ['waistHeight', waistHeight], ['bloodPressureCuff', bloodPressure], ['apobParticles', apob]] as const) {
    const answer = JSON.parse(libraryFigureJson(id));
    expect(answer).toEqual(JSON.parse(JSON.stringify({ scene, palette, contrastWeight, minimumStroke, miterLimit, figureLabel, replayLabel })));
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

// Every colour, line weight and the miter limit come from the door's answer (US-77 AC43). Without the limit the stroke
// takes the system's default (US-25 AC74): Swift keeps no number of its own.
it('US-77 AC36, AC39, AC43 the iPhone keeps no colour or miter limit of its own', () => {
  expect(existsSync(new URL('../HealthRoadmap/Library/FigureInk.swift', import.meta.url))).toBe(false);
  expect(JSON.parse(libraryFigureJson('waistHeight')).miterLimit).toBe(miterLimit);
  const swift = read('../HealthRoadmap/Library/SceneDrawing.swift');
  expect(swift).not.toMatch(/miterLimit[^\n]*\?\? \d/);
  expect(swift).toContain('miterLimit = answer.miterLimit\n');
});

// The names come with the drawing (US-77 AC43). Swift keeps no words of its own: without the engine's names the
// drawing and Replay are hidden from VoiceOver (US-25 AC74).
it('US-77 AC36, AC43 the figure and Replay carry health-core\'s accessible names, and Swift none of its own', () => {
  expect(JSON.parse(libraryFigureJson('waistMeasuring'))).toMatchObject({ figureLabel, replayLabel });
  const swift = ['FigurePlayback.swift', 'SceneDrawing.swift', 'LibraryBlocks.swift'].map(f => read('../HealthRoadmap/Library/' + f)).join('\n');
  for (const words of [figureLabel, replayLabel]) expect(swift).not.toContain(JSON.stringify(words));
});
