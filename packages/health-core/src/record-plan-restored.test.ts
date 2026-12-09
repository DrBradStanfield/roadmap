// US-77 (Brad 2026-12-10, "restore all, including the PSA. have our prior functionality"): the record plan shows
// the full plan's blood pressure crisis card, its screening follow-up cards and its raised-PSA cards, under the full
// plan's own triggers, with the same ids, words and evidence. Card for card, these ids equal the full plan's across
// the golden records, the grid and a grid of results, follow-up answers, PSA values and blood pressures.
process.env.TZ = 'Pacific/Auckland';

import { describe, expect, it } from 'vitest';
import { GOLDEN_NOW } from './blood-table.fixtures';
import { migrateFile } from './migrate';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { baseRecord, recordGoldenRecords, recordGrid } from './record-plan.fixtures';
import { createMeasurement, type RoadmapFile } from './roadmap-file';
import type { Suggestion } from './types';

const RESTORED = /^(bp-crisis|screening-(colorectal|breast|cervical|lung|dexa)-followup|screening-prostate-(repeat|elevated))$/;
const pick = (ss: Suggestion[] | undefined) => (ss ?? []).filter((s) => RESTORED.test(s.id));
const full = (file: RoadmapFile) => { try { return pick(computePlan(file, GOLDEN_NOW).results.suggestions); } catch { return []; } };
const record = (file: RoadmapFile) => pick(computeRecordPlan(file, GOLDEN_NOW)?.suggestions);

/** A record with a blood pressure pair in place of the base one. */
export function withBp(file: RoadmapFile, sys: number, dia: number): RoadmapFile {
  return {
    ...file,
    measurements: [
      ...file.measurements.filter((m) => m.metricType !== 'systolic_bp' && m.metricType !== 'diastolic_bp'),
      createMeasurement({ id: `s${sys}`, metricType: 'systolic_bp', value: sys, recordedAt: '2026-09-01', createdAt: '2026-09-01T08:00:00Z' }),
      createMeasurement({ id: `d${dia}`, metricType: 'diastolic_bp', value: dia, recordedAt: '2026-09-01', createdAt: '2026-09-01T08:00:00Z' }),
    ],
  };
}

const withScreenings = (file: RoadmapFile, s: Record<string, unknown>): RoadmapFile => ({ ...file, screenings: { ...file.screenings, ...s } as RoadmapFile['screenings'] });
const withPsa = (file: RoadmapFile, value: number, day: string, comparator?: '<' | '>'): RoadmapFile => ({
  ...file, measurements: [...file.measurements, createMeasurement({ id: `psa${comparator ?? ''}${value}${day}`, metricType: 'psa', value, recordedAt: day, createdAt: `${day}T08:00:00Z`, ...(comparator ? { comparator } : {}) })],
});
/** A blood pressure half printed as a limit (US-12 AC20). */
const withBpLimit = (file: RoadmapFile, sys: number, dia: number, comparator: '>' | '<'): RoadmapFile => {
  const f = withBp(file, sys, dia);
  return { ...f, measurements: f.measurements.map((m) => (m.metricType === 'systolic_bp' ? { ...m, comparator } : m)) };
};

const PEOPLE: Array<[string, Partial<RoadmapFile['profile']>]> = [
  ['man 56', {}], ['man 40', { birthYear: 1986 }], ['man 82', { birthYear: 1944 }],
  ['woman 60', { sex: 'female', birthYear: 1966, heightCm: 165 }], ['woman 30', { sex: 'female', birthYear: 1996, heightCm: 165 }],
  ['woman 70', { sex: 'female', birthYear: 1956, heightCm: 160 }],
];
const STATUSES: Array<Record<string, string>> = [{}, { s: 'not_organized' }, { s: 'scheduled' }, { s: 'completed', d: '2024-03' }, { s: 'completed', d: '2016-03' }, { s: 'completed' }];
const SCREENS: Array<[string, string, string, string, string]> = [
  ['colorectal', 'colorectalMethod', 'fit_annual', 'colorectalLastDate', 'colorectalResult'],
  ['colorectal', 'colorectalMethod', 'colonoscopy_10yr', 'colorectalLastDate', 'colorectalResult'],
  ['breast', 'breastFrequency', 'annual', 'breastLastDate', 'breastResult'],
  ['cervical', 'cervicalMethod', 'hpv_every_5yr', 'cervicalLastDate', 'cervicalResult'],
  ['lung', 'lungScreening', 'annual_ldct', 'lungLastDate', 'lungResult'],
  ['dexa', 'dexaScreening', 'dexa_scan', 'dexaLastDate', 'dexaResult'],
];

/** Results, follow-up answers and smokers for every screening; PSA values and answers; blood pressures. */
function restoreGrid(): Array<[string, RoadmapFile]> {
  const out: Array<[string, RoadmapFile]> = [];
  for (const [who, profile] of PEOPLE) {
    const base = baseRecord(profile);
    for (const [id, methodKey, method, dateKey, resultKey] of SCREENS) {
      for (const result of id === 'dexa' ? ['osteoporosis', 'osteopenia'] : ['abnormal', 'normal']) {
        for (const st of STATUSES) {
          for (const packYears of id === 'lung' ? [25, 10] : [undefined]) {
            out.push([`${who}, ${id} ${method} ${result} ${st.s ?? '-'} ${st.d ?? ''} ${packYears ?? ''}`, withScreenings(base, {
              [methodKey]: method, [dateKey]: '2024-01', [resultKey]: result,
              ...(st.s ? { [`${id}FollowupStatus`]: st.s } : {}), ...(st.d ? { [`${id}FollowupDate`]: st.d } : {}),
              ...(id === 'lung' ? { lungSmokingHistory: 'former_smoker', lungPackYears: packYears } : {}),
            })]);
          }
        }
      }
    }
    for (const discussion of [undefined, 'will_screen', 'elected_not_to', 'not_yet']) {
      const answered = withScreenings(base, discussion ? { prostateDiscussion: discussion } : {});
      for (const [value, day] of [[1.5, '2025-01-10'], [3, '2025-01-10'], [3.9, '2025-01-10'], [4.0, '2025-01-10'], [4.0, '2026-09-10'], [4.5, '2026-03-10'], [9, '2025-01-10'], [9, '2026-09-10']] as const) {
        out.push([`${who}, PSA ${value} ${day} ${discussion ?? '-'}`, withPsa(answered, value, day)]);
      }
      // A limit: "< 5" after a raised PSA (it does not decide), and "> 10" alone.
      out.push([`${who}, PSA 9 then < 5 ${discussion ?? '-'}`, withPsa(withPsa(answered, 9, '2025-01-10'), 5, '2026-03-10', '<')]);
      out.push([`${who}, PSA > 10 ${discussion ?? '-'}`, withPsa(answered, 10, '2026-03-10', '>')]);
    }
    for (const [sys, dia] of [[182, 95], [150, 121], [180, 119], [179, 120], [179, 119], [200, 130]]) out.push([`${who}, BP ${sys}/${dia}`, withBp(base, sys, dia)]);
    // A systolic printed as a limit: "> 180" is in the crisis range and prints as printed; "< 120" is not.
    out.push([`${who}, BP > 180/95`, withBpLimit(base, 180, 95, '>')], [`${who}, BP < 120/80`, withBpLimit(base, 120, 80, '<')]);
  }
  return out;
}

const migrate = (raw: unknown) => migrateFile(raw, { deviceId: 'golden', now: GOLDEN_NOW.toISOString() });
const CASES: Array<[string, RoadmapFile]> = [
  ...Object.entries(recordGoldenRecords()).map(([name, raw]): [string, RoadmapFile] => [name, migrate(raw)]),
  ...recordGrid(),
  ...restoreGrid(),
];

describe('US-77: the restored cards equal the full plan\'s, card for card, under its own triggers', () => {
  it.each(CASES)('%s', (_name, file) => {
    expect(record(file)).toEqual(full(file));
  });

  it('every restored card shows somewhere, with its reason, so the equality is not vacuous', () => {
    const seen = new Map<string, number>();
    for (const [, file] of CASES) for (const card of record(file)) {
      expect(card.reason, card.id).toBeTruthy();
      seen.set(card.id, (seen.get(card.id) ?? 0) + 1);
    }
    expect([...seen.keys()].sort()).toEqual(['bp-crisis', 'screening-breast-followup', 'screening-cervical-followup', 'screening-colorectal-followup',
      'screening-dexa-followup', 'screening-lung-followup', 'screening-prostate-elevated', 'screening-prostate-repeat']);
  });
});

describe('US-77: the blood pressure crisis card (a kept safety exception)', () => {
  it.each([[180, 80, true], [150, 120, true], [182, 95, true], [179, 119, false], [140, 90, false]] as const)('%d/%d shows it: %s', (sys, dia, shown) => {
    const card = record(withBp(baseRecord(), sys, dia)).find((s) => s.id === 'bp-crisis');
    expect(Boolean(card)).toBe(shown);
    if (card) expect(card).toMatchObject({ priority: 'urgent', title: 'Blood pressure in the crisis range' });
  });

  it('sits where the full plan puts it among the record\'s kept cards: after sleep, before screening', () => {
    const ids = computeRecordPlan(withBp(baseRecord(), 185, 100), GOLDEN_NOW)!.suggestions.map((s) => s.id);
    expect(ids.indexOf('bp-crisis')).toBe(ids.indexOf('sleep-light-evening') + 1);
  });
});

describe('US-77: an abnormal result shows its follow-up card in the record', () => {
  it('an abnormal FIT with no follow-up answer: "Organize colonoscopy", urgent, in place of the routine card', () => {
    const file = withScreenings(baseRecord(), { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-06', colorectalResult: 'abnormal' });
    const ids = computeRecordPlan(file, GOLDEN_NOW)!.suggestions.map((s) => s.id);
    expect(ids).toContain('screening-colorectal-followup');
    expect(ids).not.toContain('screening-colorectal-upcoming');
    expect(record(file)[0]).toMatchObject({ priority: 'urgent', title: 'Organize colonoscopy' });
  });

  it('while the PSA is raised, "Elevated PSA" shows without the prostate start card, as in the full plan', () => {
    const file = withPsa(baseRecord(), 9, '2026-09-10');
    const ids = computeRecordPlan(file, GOLDEN_NOW)!.suggestions.map((s) => s.id);
    expect(ids).toContain('screening-prostate-elevated');
    expect(ids).not.toContain('screening-prostate');
  });
});

describe('US-77: the restored cards on their boundaries and limits', () => {
  const ids = (file: RoadmapFile) => record(file).map((c) => c.id);
  it('a PSA of 3.9 raises nothing; 4.0 raises "Elevated PSA", as in the full plan', () => {
    expect(ids(withPsa(baseRecord(), 3.9, '2026-09-10'))).toEqual([]);
    expect(ids(withPsa(baseRecord(), 4.0, '2026-09-10'))).toEqual(['screening-prostate-elevated']);
    expect(record(withPsa(baseRecord(), 4.0, '2026-09-10'))).toEqual(full(withPsa(baseRecord(), 4.0, '2026-09-10')));
  });

  it('"< 5" after a raised PSA keeps the repeat once due, with no "Elevated PSA"; "> 10" is raised and prints as printed', () => {
    const vague = withPsa(withPsa(baseRecord(), 9, '2025-01-10'), 5, '2026-03-10', '<');
    expect(ids(vague)).toEqual(['screening-prostate-repeat']);
    expect(record(vague)).toEqual(full(vague));
    const over = record(withPsa(baseRecord(), 10, '2026-03-10', '>')).find((c) => c.id === 'screening-prostate-elevated');
    expect(over?.description).toContain('> 10.0 ng/mL');
  });

  it('a systolic printed as "> 180" shows the crisis card with the limit as printed; "< 120" does not', () => {
    const crisis = record(withBpLimit(baseRecord(), 180, 95, '>')).find((c) => c.id === 'bp-crisis');
    expect(crisis?.description).toMatch(/^Your BP of > ?180\/95 mmHg/);
    expect(record(withBpLimit(baseRecord(), 180, 95, '>'))).toEqual(full(withBpLimit(baseRecord(), 180, 95, '>')));
    expect(ids(withBpLimit(baseRecord(), 120, 80, '<'))).toEqual([]);
  });
});
