// US-67 AC7. Regenerate with vitest -u and check each change before updating the Swift pin.
import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { chatProfileRows, readProposedEdits, statedProfile, unsavedProfile } from '../../packages/health-core/src/chat-edits-apply';
import { chatRefusalLines, refuseUnreadableEdits } from '../../packages/health-core/src/chat-edit-refusals';
import { chatEditsPreview } from './chat-edits';
import { newRecord } from './my-data';

const table = join(__dirname, '../../packages/health-core/src/__fixtures__/chat-edit-cases.json');
const now = '2026-11-02T08:00:00.000Z';
const sex = { kind: 'profile', sex: 'male', heightCm: null } as const;
const height = { kind: 'profile', sex: null, heightCm: 178 };
const medication = { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' };
const bad = { kind: 'field' };
const held = { sex: 'female', heightCm: 172 } as const;

function row(name: string, edits: unknown, saved: { sex?: 'male' | 'female'; heightCm?: number } = {}, us = false) {
  const file = newRecord(now, 'test', us ? 'en-US' : 'en-NZ', us ? 'America/New_York' : 'Pacific/Auckland');
  const profile = { ...file.profile, ...saved };
  const { medications, review } = chatEditsPreview({ ...file, profile }, edits, now, now.slice(0, 10));
  const read = refuseUnreadableEdits(readProposedEdits(edits));
  const units = profile.unitSystem ?? 'si';
  const stated = statedProfile(read.edits);
  const pending = stated && unsavedProfile(stated, profile, units);
  const rows = pending ? chatProfileRows(pending, profile, units) : [];
  const refused = chatRefusalLines(read.refusals);
  expect(medications?.refusal ?? null).toBe(refused.medications);
  expect(review?.refusal ?? null).toBe(refused.review);
  return {
    name, profile, edits, rows, refused,
    phone: { medications: medications?.lines ?? [], review: review?.lines ?? [] },
  };
}

it('US-67 AC7 keeps the profile values and refusals in order', async () => {
  const cases = [
    row('height first in reply', [height, sex]),
    row('last stated field wins', [{ ...height, heightCm: 180 }, sex, height], held),
    row('US replacements', [height, sex], held, true),
    row('same displayed values', [{ ...sex, sex: 'female', heightCm: 172.1 }], held),
    row('one pending field', [height, sex], { sex: 'male' }),
    row('medication saves beside refused review', [medication, height, bad]),
    row('refused medication beside profile', [{ kind: 'medication' }, sex]),
    row('both refused', [bad, { kind: 'medication' }]),
    row('unreadable list', {}),
  ];
  await expect(JSON.stringify({ cases }, null, 2) + '\n').toMatchFileSnapshot(table);
});

it('US-67 AC7 matches the Swift replay pin', () => {
  const swift = readCode(join(__dirname, '../HealthRoadmapTests/ChatEditTableTests.swift'));
  const pin = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
  expect(createHash('sha256').update(readFileSync(table)).digest('hex')).toBe(pin);
});
