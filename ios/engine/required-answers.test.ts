// US-25 AC64. Capture the phone's answers before decoding. Only the plan clock varies.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { buildErasedFile } from '../../packages/health-core/src/erase';
import { DOORS } from './contract';
import { answeredText } from './bundle.test-helpers';
import { newRecord, readRecord } from './my-data';

process.env.TZ = 'UTC';
const now = '2026-10-21T08:00:00.000Z';
const deviceId = 'phone';
const sample = JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8'));
const measurements = Array.from({ length: 730 }, (_, i) => ({
  id: 'weight-' + i, recordedAt: new Date(Date.UTC(2026, 9, 20 - i)).toISOString().slice(0, 10),
  metricType: 'weight', value: 70 + i % 5, createdAt: now, source: 'manual', status: 'active', correctsId: null, externalId: null,
}));
const long = { ...sample, measurements };
const stored = readRecord(JSON.stringify(long), now, deviceId);
const records = {
  empty: newRecord(now, deviceId, 'en-NZ', 'Pacific/Auckland'),
  typical: sample, long,
  conventional: { ...sample, profile: { ...sample.profile, unitSystem: 'conventional' } },
  erased: buildErasedFile({ stored, own: stored, device: null, ctx: { now, deviceId } }),
};

function capture(name: string, record: string) {
  const edits = name === 'empty' ? [] : [
    parseProposedEdit('propose_medication_edit', { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }),
    parseProposedEdit('propose_field_edit', name === 'erased' ? { field: 'systolicBp', value: 128, unit: 'mmHg' }
      : { field: 'ldlC', value: 130, unit: 'mg/dL' }),
  ];
  return {
    screenJson: answeredText('screenJson', record, now, deviceId, '{}', name === 'conventional').replace(/"ms":\d+/, '"ms":0'),
    historyJson: answeredText('historyJson', record, 'weight', now, deviceId, '{}'),
    chatEditsJson: answeredText('chatEditsJson', record, JSON.stringify(edits), now, deviceId, now.slice(0, 10), '{}'),
    remindersJson: answeredText('remindersJson', record, now, deviceId, name === 'empty' ? undefined : '{}'),
  };
}
const rows = Object.entries(records).map(([name, file]) => ({ name, ...capture(name, JSON.stringify(file)) }));

it('US-25 AC64 captures the same answers for XCTest', () => {
  const path = join(__dirname, '__fixtures__/required-answers.json');
  const text = JSON.stringify(rows, null, 2) + '\n';
  if (process.env.WRITE_REQUIRED_ANSWERS) writeFileSync(path, text);
  expect(readFileSync(path, 'utf8') === text).toBe(true);
  const hash = createHash('sha256').update(text).digest('hex');
  expect(readFileSync(join(__dirname, '../HealthRoadmapTests/RequiredAnswersTests.swift'), 'utf8')).toContain(hash);
});

it('screenJson keeps My health when the plan needs details', () => {
  const screens = rows.map(({ screenJson }) => DOORS.screenJson.result.parse(JSON.parse(screenJson)));
  expect(screens.map((s) => s.myData.unitSystem)).toEqual(['si', 'si', 'si', 'conventional', 'si']);
  expect(screens.map((s) => s.plan.planError === true)).toEqual([true, false, false, false, true]);
  expect(screens[1].plan.sections?.length).toBeGreaterThan(0);
  expect(screens[3].plan.usProducts?.length).toBeGreaterThan(0);
  expect(screens[4].myData.eraseEpoch).toBe(1);
});

it('historyJson keeps every row and the display unit', () => {
  const histories = rows.map(({ historyJson }) => DOORS.historyJson.result.parse(JSON.parse(historyJson)));
  expect(histories.map((h) => h.rows.length)).toEqual([0, 1, 730, 1, 0]);
  expect(histories.map((h) => h.unit)).toEqual(['kg', 'kg', 'kg', 'lbs', 'kg']);
  expect(histories[2].rows.at(-1)?.id).toBe('weight-729');
});

it('chatEditsJson carries undo and seen unchanged and can refuse the review alone', () => {
  const edits = rows.map(({ chatEditsJson }) => DOORS.chatEditsJson.result.parse(JSON.parse(chatEditsJson)));
  expect(edits[0]).toEqual({ medications: null, review: null });
  expect(edits[1].medications?.undo).toMatchObject({ kind: 'chatUndo' });
  expect(edits[2].review?.seen).toEqual([['ldl:2026-10-21', null]]);
  expect(edits[3].review?.lines[0].text).toContain('mg/dL');
  expect(edits[4].review?.refusal).toBeTruthy();
  expect(edits[4].medications?.lines).toHaveLength(1);
});

it('remindersJson returns firstSeen only when asked and advances the epoch on erase', () => {
  const lists = rows.map(({ remindersJson }) => DOORS.remindersJson.result.parse(JSON.parse(remindersJson)));
  expect(lists.map((list) => list.firstSeen)).toEqual([undefined, {}, {}, {}, {}]);
  expect(lists.map((list) => list.eraseEpoch)).toEqual([0, 0, 0, 0, 1]);
  expect(lists[1].notifications[0].hour).toBe(9);
});
