// US-54 AC5f: a birth year the website emptied is held as null, and a birth month alone is then saved as on a record with no year.
import { expect, it } from 'vitest';
import { applyEdit } from './my-data';
import { callTool } from '../../packages/health-core/src/mcp-tools';
import { createEmptyFile, type RoadmapProfile } from '../../packages/health-core/src/roadmap-file';
import { stampProfile } from '../../packages/health-core/src/state-edits';

const NOW = '2026-10-21T08:00:00.000Z';
/** The website's clear: a stamped null in place of the answer. */
const held = (profile: { [K in keyof RoadmapProfile]?: RoadmapProfile[K] | null }) =>
  stampProfile(createEmptyFile({ deviceId: 'synthetic', now: '2026-09-01T08:00:00.000Z' }), profile as Partial<RoadmapProfile>, '2026-09-02T08:00:00.000Z');

const DOORS = {
  connector: (file: ReturnType<typeof held>, birth: { birthYear?: number; birthMonth?: number }) => {
    const outcome = callTool('update_profile', birth, { file, now: NOW, deviceId: 'synthetic' } as Parameters<typeof callTool>[2]);
    return outcome.status === 'ok' && 'file' in outcome ? outcome.file!.profile : outcome;
  },
  iPhone: (file: ReturnType<typeof held>, birth: { birthYear?: number; birthMonth?: number }) => {
    const outcome = applyEdit(file, { kind: 'profile', ...birth }, NOW);
    return outcome.ok ? outcome.file.profile : outcome;
  },
};
const REFUSED = expect.stringContaining('Your birth month cannot be in the future.');

for (const [door, write] of Object.entries(DOORS)) {
  it(`US-54 AC5f, ${door}: with the year emptied, any month is saved and the year stays empty`, () => {
    for (const birthMonth of [1, 3, 12]) expect(write(held({ birthYear: null }), { birthMonth })).toMatchObject({ birthYear: null, birthMonth });
  });

  it(`US-54 AC5f, ${door}: with the month emptied, a year is judged with January`, () => {
    expect(write(held({ birthYear: 1980, birthMonth: null }), { birthYear: 2026 })).toMatchObject({ birthYear: 2026, birthMonth: null });
  });

  it(`US-54 AC5b, ${door}: control, a month after this one is still refused beside a held year`, () => {
    const outcome = write(held({ birthYear: 2026 }), { birthMonth: 12 });
    expect(outcome).toMatchObject(door === 'iPhone' ? { ok: false, message: REFUSED } : { status: 'rejected', text: REFUSED });
  });
}
