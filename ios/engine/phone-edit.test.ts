import { describe, expect, it } from 'vitest';
import { answered } from './bundle.test-helpers';
import { FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';
import { EDIT } from './contract';
import { guardedEdit, refuse, type EditTarget } from './guarded-edit';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

describe('the shared refusal table (I-2 step 4, US-25 AC11g, AC17e, AC25; US-05 AC2; US-66 AC6)', () => {
  async function changedRecord(): Promise<RoadmapFile> {
    const web = await recordWith(['2026-10-01'], 'web');
    const lab = (id: string, metricName: string, value: number, unit: string, core: boolean) => ({
      id, metricName, ...(core ? { core: true } : null), value, unit, referenceLow: null, referenceHigh: null,
      recordedAt: '2026-10-01T00:00:00.000Z', createdAt: NOW, source: 'manual', status: 'active', correctsId: null,
    });
    return {
      ...web, profile: { ...web.profile, unitSystem: 'conventional', lpaUnit: 'mg/dL' },
      labValues: [lab('ldl-1', 'ldl', 3.1, 'mmol/L', true), lab('ferritin-1', 'ferritin', 80, 'µg/L', false), lab('lpa-1', 'lpa', 50, 'nmol/L', true)],
    } as RoadmapFile;
  }
  const metric = { units: 'si', lpaUnit: 'nmol/L' };
  const us = { units: 'conventional', lpaUnit: 'nmol/L' };
  // [row, edit, units the sheet showed, erased since the sheet opened, expected answer]
  const ROWS: Array<[string, (file: RoadmapFile) => object, { units: string; lpaUnit: string }, boolean, string]> = [
    ['a new value after a units change', () => ({ kind: 'add', metric: 'weight', value: 81, day: '2026-10-02' }), metric, false, 'units-changed'],
    ['a measurement\'s correction after a units change', (file) => ({ kind: 'correct', id: file.measurements[0].id, value: 81 }), metric, false, 'units-changed'],
    ['a core lab row\'s correction after a units change', () => ({ kind: 'correct', id: 'ldl-1', value: 3.0 }), metric, false, 'units-changed'],
    ['a lab row\'s correction after a units change (its own unit)', () => ({ kind: 'correct', id: 'ferritin-1', value: 85 }), metric, false, 'ok'],
    ['a height after a units change', () => ({ kind: 'profile', height: 170 }), metric, false, 'units-changed'],
    ['a sex after a units change (no number)', () => ({ kind: 'profile', sex: 'female' }), metric, false, 'ok'],
    ['a new Lp(a) after its unit changed', () => ({ kind: 'add', metric: 'lpa', value: 50, day: '2026-10-02' }), us, false, 'units-changed: Lp(a)'],
    ['an Lp(a) correction after its unit changed', () => ({ kind: 'correct', id: 'lpa-1', value: 60 }), us, false, 'units-changed: Lp(a)'],
    ['an occupied day', () => ({ kind: 'add', metric: 'weight', value: 170, day: '2026-10-01' }), us, false, 'slot-occupied'],
    ['any edit after an erase since', () => ({ kind: 'profile', sex: 'female' }), us, true, 'erased'],
    ['a new value after a units change and an erase since', () => ({ kind: 'add', metric: 'weight', value: 81, day: '2026-10-02' }), metric, true, 'units-changed'],
    ['the units the record already holds', () => ({ kind: 'units', unitSystem: 'conventional' }), us, false, 'ok, unchanged'],
  ];
  const answerOf = (out: { ok: boolean; reason?: string; message?: string }) =>
    (out.ok ? 'ok' : out.reason === 'units-changed' && out.message?.includes('Lp(a)') ? 'units-changed: Lp(a)' : out.reason);

  it.each(ROWS)('the cloud session: %s', async (_row, edit, shown, erased, expected) => {
    const file = await changedRecord();
    const dropbox = new FakeDropbox();
    dropbox.put(file);
    const { engine } = await phone(dropbox);
    const { erase, record } = JSON.parse(await engine.cloudOpen('dropbox', 'ios-1', false, false)) as { erase: string; record: string };
    const out = JSON.parse(engine.cloudEdit(JSON.stringify(edit(file)), erased ? 'an earlier erase' : erase, shown.units, NOW, '{}', shown.lpaUnit));
    expect(answerOf(out)).toBe(expected.replace(', unchanged', ''));
    if (expected === 'slot-occupied') expect(out.existingId).toBe(file.measurements[0].id);
    if (expected === 'ok, unchanged') expect(out.record).toBe(record);
  });

  it.each(ROWS)('the phone file: %s', async (_row, edit, shown, erased, expected) => {
    const file = await changedRecord();
    file.meta.eraseEpoch = 3;
    const record = JSON.stringify(file, null, 2);
    const out = answered('phoneEdit', record, JSON.stringify(edit(file)), erased ? 2 : 3, shown.units, shown.lpaUnit, NOW, 'ios-1', '{}');
    expect(answerOf(out)).toBe(expected.replace(', unchanged', ''));
    if (expected === 'slot-occupied') expect(out.existingId).toBe(file.measurements[0].id);
    if (expected === 'ok, unchanged') expect(out.record).toBe(record);
    if (expected === 'ok') expect(JSON.parse(out.record)).not.toEqual(file);
    if (!out.ok) expect(out).not.toHaveProperty('record');
    if (expected.startsWith('units-changed') || expected === 'erased') {
      const subject = expected === 'erased' ? 'record' : expected === 'units-changed' ? 'units' : 'Lp(a) unit';
      expect(out.message).toBe(`Your ${subject} changed while this was open, so this was not saved. Close this and enter the value again.`);
    }
  });

  it.each(ROWS)('a plain record: %s', async (_row, edit, shown, erased, expected) => {
    const before = await changedRecord();
    let file = before;
    const target: EditTarget = {
      get file() { return file; },
      stale: () => (erased ? refuse('erased', 'erased since') : null),
      commit: (next) => { file = next; return null; },
      answer: () => ({ record: JSON.stringify(file) }),
    };
    const out = guardedEdit(target, EDIT.parse(edit(file)), { ...shown, choicesJson: '{}' }, NOW);
    expect(answerOf(out)).toBe(expected.replace(', unchanged', ''));
    // A refusal or no change must commit nothing.
    if (expected === 'ok') {
      expect(file).not.toBe(before);
      expect(JSON.parse((out as { record: string }).record)).toEqual(JSON.parse(JSON.stringify(file)));
    } else {
      expect(file).toBe(before);
    }
  });
});

describe('US-25 AC11g, AC17e: the phone file', () => {
  it('uses the captured per-test choice and keeps legacy output on an unchanged edit', async () => {
    const file = await recordWith([], 'phone');
    const record = JSON.stringify(file, null, 2);
    const edit = JSON.stringify({ kind: 'add', metric: 'weight', value: 160, day: '2026-10-01' });
    const saved = answered('phoneEdit', record, edit, 0, 'si', 'nmol/L', NOW, 'phone', '{"weight":"conventional"}');
    expect(JSON.parse(saved.record).measurements[0].value).toBeCloseTo(72.57, 1);
    const same = answered('applyEditJson', record, '{"kind":"units","unitSystem":"si"}', NOW, 'phone');
    expect(same.record).toBe(JSON.stringify(file));
  });

  it('keeps Health counts and the original bytes when there is nothing to write', async () => {
    const record = JSON.stringify(await recordWith([], 'phone'), null, 2);
    const edit = JSON.stringify({ kind: 'healthRecords', records: [] });
    expect(answered('phoneEdit', record, edit, 0, 'si', 'nmol/L', NOW, 'phone', '{}'))
      .toMatchObject({ ok: true, record, healthRecords: { added: 0, corrected: 0, withdrawn: 0 } });
    expect(answered('phoneEdit', record, '{', 0, 'si', 'nmol/L', NOW, 'phone', '{}'))
      .toMatchObject({ kind: 'refused', reason: 'invalid-edit' });
  });
});
