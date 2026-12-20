// US-25 AC13i: Apple Health's height fills an empty profile height only (AC13), and a height
// cleared on the website is empty: a stamped null (US-10 AC9), which My data already shows as
// no height. Every reader of "the profile has no height" must agree on the same three states.
import { describe, expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import { importDeviceSamples, type DeviceSample } from '../../packages/health-core/src/device-import';
import { profileRows } from '../../packages/health-core/src/record-rows';
import { chatProfileRows, unsavedProfile } from '../../packages/health-core/src/chat-edits-apply';
import { stampProfile } from '../../packages/health-core/src/state-edits';
import { mergeFiles } from '../../packages/health-core/src/merge';
import type { RoadmapFile, RoadmapProfile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-10-21T08:00:00.000Z';
const height = (value = 172): DeviceSample => ({ externalId: 'h1', metricType: 'height', value, measuredAt: '2026-10-21T08:30:00+13:00' });

const blank = () => newRecord('2026-10-01T00:00:00.000Z', 'phone', 'en-NZ', 'Pacific/Auckland');
const held = () => stampProfile(blank(), { heightCm: 180 }, '2026-10-02T00:00:00.000Z');
/** The web's clear (US-10 AC9): the key kept as a stamped null. */
const cleared = () => stampProfile(held(), { heightCm: null } as unknown as Partial<RoadmapProfile>, '2026-10-03T00:00:00.000Z');

describe('US-25 AC13i: a height cleared on the website is empty to Apple Health, as to every other reader', () => {
  it.each<[string, () => RoadmapFile, boolean]>([
    ['never set', blank, true],
    ['cleared on the website (null)', cleared, true],
    ['held (180 cm)', held, false],
  ])('%s', (_name, make, empty) => {
    const file = make();
    if (_name.startsWith('cleared')) expect(file.profile.heightCm).toBeNull();
    const imported = importDeviceSamples(file, [height()], { now: NOW, source: 'apple_health' });
    const door = applyEdit(file, { kind: 'appleHealth', samples: [height()] }, NOW);
    if (!door.ok) throw new Error(door.message);
    const chat = unsavedProfile({ kind: 'profile', sex: null, heightCm: 172 }, file.profile, 'si')!;
    expect({
      myDataShowsNone: profileRows(file, NOW).profile.height === null,
      chatReplacesNothing: chatProfileRows(chat, file.profile, 'si')[0].replaces === null,
      importFills: imported.heightSet,
      importHeight: imported.file.profile.heightCm,
      importSaysHeld: imported.skipped.held === 1,
      phoneDoorHeight: door.file.profile.heightCm,
    }).toEqual({
      myDataShowsNone: empty,
      chatReplacesNothing: empty,
      importFills: empty,
      importHeight: empty ? 172 : 180,
      importSaysHeld: !empty,
      phoneDoorHeight: empty ? 172 : 180,
    });
  });

  it("the height Health fills is kept when the phone's copy meets the website's cleared copy", () => {
    const web = cleared();
    const phone = importDeviceSamples(web, [height()], { now: NOW, source: 'apple_health' }).file;
    expect(mergeFiles(phone, web, { deviceId: 'phone', now: NOW }).profile.heightCm).toBe(172);
    expect(mergeFiles(web, phone, { deviceId: 'web', now: NOW }).profile.heightCm).toBe(172);
  });
});
