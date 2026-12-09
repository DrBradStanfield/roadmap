// The screening test history through the phone's doors (record demo, 9 Dec): the three edit kinds through
// applyEditJson, the door Swift calls for the phone's own file (cloudEdit takes the same Edit), and
// myData.screeningHistory in screenJson. Synthetic records only.
import { describe, expect, it } from 'vitest';
import type { Edit } from './contract';
import { applyEditJson, newRecordJson, screenJson } from './entry';
import type { Refusal } from './my-data';

const NOW = '2026-09-01T09:00:00.000Z';
const DEVICE = 'ios-1';
const start = () => {
  const born = JSON.parse(applyEditJson(newRecordJson(NOW, DEVICE, 'en-NZ', 'Pacific/Auckland'), JSON.stringify({ kind: 'profile', sex: 'female', birthYear: 1970, birthMonth: 1 }), NOW, DEVICE));
  return born.record as string;
};

function edit(record: string, e: Edit): { ok: boolean; record?: string; reason?: string } {
  try {
    return JSON.parse(applyEditJson(record, JSON.stringify(e), NOW, DEVICE));
  } catch (error) {
    return { ok: false, reason: (error as Refusal).reason };
  }
}
const ok = (record: string, e: Edit) => {
  const out = edit(record, e);
  if (!out.ok || !out.record) throw new Error(`refused: ${out.reason}`);
  return out.record;
};
type Entry = { id: string | null; dateLabel: string; methodLabel: string; resultLabel: string | null; derived: boolean };
const history = (record: string, screening = 'colorectal'): Entry[] =>
  JSON.parse(screenJson(record, NOW, DEVICE)).myData.screeningHistory[screening];
const lines = (record: string, screening = 'colorectal') =>
  history(record, screening).map((e) => `${e.dateLabel} · ${e.methodLabel} · ${e.resultLabel ?? '-'}${e.derived ? ' (derived)' : ''}`);
const fit = (date: string, result: string | null = 'normal'): Edit => ({ kind: 'screeningTest', screening: 'colorectal', method: 'fit_annual', date, result });

describe('screening test edits through applyEditJson', () => {
  it('records two tests, then lists both newest first in screenJson', () => {
    const record = ok(ok(start(), fit('2025-09')), fit('2026-08', 'abnormal'));
    expect(lines(record)).toEqual(['Aug 2026 · FIT test (annual) · Abnormal', 'Sep 2025 · FIT test (annual) · Normal']);
    expect(JSON.parse(record).screenings).toMatchObject({ colorectalLastDate: '2026-08', colorectalResult: 'abnormal' });
  });

  it('every screening is listed, empty when it has no test', () => {
    expect(Object.keys(JSON.parse(screenJson(start(), NOW, DEVICE)).myData.screeningHistory).sort())
      .toEqual(['breast', 'cervical', 'colorectal', 'dexa', 'lung', 'prostate']);
    expect(history(start())).toEqual([]);
  });

  it('corrects by id, and retracts by id back to the older test', () => {
    const record = ok(ok(start(), fit('2025-09')), fit('2026-08'));
    const newest = history(record)[0].id!;
    const corrected = ok(record, { kind: 'screeningTestCorrect', id: newest, screening: 'colorectal', method: 'fit_annual', date: '2026-07', result: 'abnormal' });
    expect(lines(corrected)).toEqual(['Jul 2026 · FIT test (annual) · Abnormal', 'Sep 2025 · FIT test (annual) · Normal']);
    const retracted = ok(corrected, { kind: 'screeningTestRetract', screening: 'colorectal', id: history(corrected)[0].id });
    expect(lines(retracted)).toEqual(['Sep 2025 · FIT test (annual) · Normal']);
    expect(JSON.parse(retracted).screenings).toMatchObject({ colorectalLastDate: '2025-09', colorectalResult: 'normal' });
  });

  it('a form answer shows as a derived entry, which a correct with a null id turns into a row', () => {
    const answered = ok(ok(start(), { kind: 'screening', key: 'colorectal_method', value: 'fit_annual' }), { kind: 'screening', key: 'colorectal_last_date', value: '2025-09' });
    expect(lines(answered)).toEqual(['Sep 2025 · FIT test (annual) · - (derived)']);
    const corrected = ok(answered, { kind: 'screeningTestCorrect', id: null, screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: 'normal' });
    expect(lines(corrected)).toEqual(['Sep 2025 · FIT test (annual) · Normal']);
  });

  it.each<[string, Edit, string]>([
    ['an unknown screening', { kind: 'screeningTest', screening: 'skin', method: 'fit_annual', date: '2025-09', result: null }, 'invalid-value'],
    ['a method the screening lacks', { kind: 'screeningTest', screening: 'colorectal', method: 'annual', date: '2025-09', result: null }, 'invalid-value'],
    ['a future month', fit('2026-10'), 'invalid-value'],
    ['a month past ten years', fit('2015-09'), 'invalid-value'],
    ['a result the screening lacks', fit('2025-09', 'osteopenia'), 'invalid-value'],
    ['a correct of an unknown id', { kind: 'screeningTestCorrect', id: 'nope', screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: null }, 'not-found'],
    ['a retract of an unknown id', { kind: 'screeningTestRetract', screening: 'colorectal', id: 'nope' }, 'not-found'],
  ])('refuses %s', (_name, e, reason) => {
    expect(edit(start(), e)).toMatchObject({ ok: false, reason });
  });
});
