// US-77 AC15, AC16: the record plan shows none of the full plan's cards a value or a symptom answer raises: the blood
// pressure crisis card, the screening follow-up cards, the raised-PSA cards and the abnormal-uterine-bleeding card.
// The full plan (the web) keeps each, under its own trigger, unchanged. Checked across the golden records, the grid and
// a grid of results, follow-up answers, PSA values, bleeding answers and blood pressures.
process.env.TZ = 'Pacific/Auckland';

import { describe, expect, it } from 'vitest';
import { GOLDEN_NOW } from './blood-table.fixtures';
import { migrateFile } from './migrate';
import { computePlan } from './plan';
import { derivePlanInputs } from './plan-inputs';
import { rawDose } from './mappings';
import { recordAlerts } from './record-alerts';
import { computeRecordPlan } from './record-plan';
import { addLabEgfr, baseRecord, recordGoldenRecords, recordGrid, withBp } from './record-plan.fixtures';
import { createLabValue, createMeasurement, type RoadmapFile } from './roadmap-file';
import type { Suggestion } from './types';

const RESTORED = /^(bp-crisis|screening-(colorectal|breast|cervical|lung|dexa)-followup|screening-prostate-(repeat|elevated)|screening-endometrial-bleeding)$/;
const pick = (ss: Suggestion[] | undefined) => (ss ?? []).filter((s) => RESTORED.test(s.id));
const full = (file: RoadmapFile) => { try { return pick(computePlan(file, GOLDEN_NOW).results.suggestions); } catch { return []; } };
const record = (file: RoadmapFile) => pick(computeRecordPlan(file, GOLDEN_NOW)?.suggestions);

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
    for (const bleeding of ['yes_need_to_report', 'yes_reported', 'no']) out.push([`${who}, bleeding ${bleeding}`, withScreenings(base, { endometrialAbnormalBleeding: bleeding })]);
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

describe('US-77 AC15, AC16: the record shows none of the full plan\'s raised cards; the full plan keeps them', () => {
  // The one exception asks for the month of a completed follow-up (US-07 AC1n).
  it.each(CASES)('%s', (_name, file) => {
    expect(record(file).filter((card) => !/^Add your (breast follow-up|colposcopy|follow-up scan) date$/.test(card.title))).toEqual([]);
  });

  it('the full plan shows every one of them somewhere in the grid, with its reason, so the check is not vacuous', () => {
    const seen = new Set<string>();
    for (const [, file] of CASES) for (const card of full(file)) {
      expect(card.reason, card.id).toBeTruthy();
      seen.add(card.id);
    }
    expect([...seen].sort()).toEqual(['bp-crisis', 'screening-breast-followup', 'screening-cervical-followup', 'screening-colorectal-followup',
      'screening-dexa-followup', 'screening-endometrial-bleeding', 'screening-lung-followup', 'screening-prostate-elevated', 'screening-prostate-repeat']);
  });

  it('a pressure of 186/122, a PSA of 6.0 and a bleeding answer: the full plan raises its cards, the record none and no urgent card', () => {
    const man = withPsa(withBp(baseRecord(), 186, 122), 6.0, '2026-09-10');
    const woman = withScreenings(withBp(baseRecord({ sex: 'female', birthYear: 1966, heightCm: 165 }), 186, 122), { endometrialAbnormalBleeding: 'yes_need_to_report' });
    expect(full(man).map((c) => c.id)).toEqual(expect.arrayContaining(['bp-crisis', 'screening-prostate-elevated']));
    expect(full(woman).map((c) => c.id)).toEqual(expect.arrayContaining(['bp-crisis', 'screening-endometrial-bleeding']));
    for (const file of [man, woman]) {
      const cards = computeRecordPlan(file, GOLDEN_NOW)!.suggestions;
      expect(cards.filter((c) => RESTORED.test(c.id) || c.priority === 'urgent')).toEqual([]);
    }
  });

  it('an abnormal result shows no routine due card in the record: no date is worked out after it', () => {
    const file = withScreenings(baseRecord(), { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-06', colorectalResult: 'abnormal' });
    const ids = computeRecordPlan(file, GOLDEN_NOW)!.suggestions.map((s) => s.id).filter((id) => id.startsWith('screening-colorectal'));
    expect(ids).toEqual([]);
    const normal = withScreenings(baseRecord(), { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-06', colorectalResult: 'normal' });
    expect(computeRecordPlan(normal, GOLDEN_NOW)!.suggestions.map((s) => s.id)).toContain('screening-colorectal-upcoming');
  });

  it('a raised PSA does not withhold the prostate start card: the record\'s cards follow age and sex alone', () => {
    const ids = computeRecordPlan(withPsa(baseRecord(), 9, '2026-09-10'), GOLDEN_NOW)!.suggestions.map((s) => s.id);
    expect(ids).toContain('screening-prostate');
    expect(ids).not.toContain('screening-prostate-elevated');
  });
});

describe('US-73 AC31: My health uses the full plan\'s safety cards, word for word and under its conditions', () => {
  const SAFETY = ['bp-crisis', 'egfr-low', 'potassium-alert', 'screening-endometrial-bleeding'];
  const planned = (file: RoadmapFile) => { try { return computePlan(file, GOLDEN_NOW).results.suggestions; } catch { return undefined; } };
  const alerts = (file: RoadmapFile) => recordAlerts(derivePlanInputs(file, rawDose, GOLDEN_NOW), GOLDEN_NOW);

  it('across every record with a height', () => {
    const seen = new Set<string>();
    const labs = addLabEgfr(baseRecord(), 20);
    labs.labValues.push(createLabValue({ id: 'k', metricName: 'Potassium', value: 6.5, unit: 'mmol/L',
      recordedAt: '2026-09-01', createdAt: GOLDEN_NOW.toISOString() }));
    const cases: typeof CASES = [...CASES, ['both lab alerts', labs]];
    for (const [name, file] of cases) {
      const plan = planned(file);
      if (!plan) continue;
      const shown = alerts(file);
      expect(shown, name).toEqual(plan.filter((s) => SAFETY.includes(s.id)).map((s) =>
        s.id !== 'screening-endometrial-bleeding' ? { ...s, readingDate: expect.stringMatching(/^Reading from /) } : s));
      shown.forEach((s) => seen.add(s.id));
    }
    expect([...seen].sort()).toEqual(SAFETY);
  });
});
