// The synthetic records the plan characterisation feeds the web and the iPhone engine (US-30 AC9).
// The first five builders are copied from PR 2481's my-data-records.fixture.ts (not on main when this
// was written); the rest add what the plan turns on: sex, age bounds, height, each lipid marker, glucose
// ranges, a raised PSA, each screening's ages, the medicine steps, both unit systems, stored values the
// plan refuses. Built through the iPhone engine's own edits; rows an import would leave are pushed raw.
import type { Comparator } from '@roadmap/health-core/lab-limits';
import type { FileScreenings, RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { applyEdit, newRecord } from '../../../ios/engine/my-data';

// The same calendar day, 15 Nov, in UTC, America/Los_Angeles and Pacific/Auckland (CI's zones).
export const NOW = '2026-11-15T09:00:00.000Z';
export const at = (ago: number) => new Date(Date.parse(NOW) - ago * 86_400_000).toISOString().slice(0, 10);

type EditIn = Parameters<typeof applyEdit>[1];
function apply(file: RoadmapFile, edit: EditIn): RoadmapFile {
  const out = applyEdit(file, edit, NOW);
  if (!out.ok) throw new Error(`${JSON.stringify(edit)}: ${out.message}`);
  return out.file;
}
const idOf = (file: RoadmapFile, metric: string, day: string) =>
  [...file.measurements, ...file.labValues].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric && r.recordedAt.startsWith(day) && (r.status ?? 'active') === 'active')!.id;
/** A row as an import would leave it: a limit, or a value the app's adds refuse. */
function raw(file: RoadmapFile, metric: string, value: number, day: string, comparator?: Comparator): RoadmapFile {
  const like = [...file.measurements, ...file.labValues].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric);
  if (!like) throw new Error(`no ${metric} row to copy`);
  const row = { ...like, id: `raw-${metric}-${day}`, value, recordedAt: day, correctsId: null, status: 'active' as const, ...(comparator ? { comparator } : {}) };
  return 'metricType' in row ? { ...file, measurements: [...file.measurements, row] } : { ...file, labValues: [...file.labValues, row] };
}

type Profile = { sex?: 'male' | 'female'; birthYear?: number; birthMonth?: number; height?: number };
/** A record with this profile and these values, each [metric, value, days ago]. */
function person(profile: Profile, values: ReadonlyArray<readonly [string, number, number]>, locale = 'en-NZ'): RoadmapFile {
  let file = newRecord(NOW, 'phone', locale, locale === 'en-US' ? 'America/New_York' : 'Pacific/Auckland');
  if (Object.keys(profile).length) file = apply(file, { kind: 'profile', ...profile } as EditIn);
  for (const [metric, value, ago] of values) file = apply(file, { kind: 'add', metric, value, day: at(ago) });
  return file;
}
const pressure = (file: RoadmapFile, systolic: number, diastolic: number, ago: number) =>
  apply(file, { kind: 'bloodPressure', systolic, diastolic, day: at(ago), replace: false } as EditIn);
const meds = (file: RoadmapFile, rows: ReadonlyArray<readonly [string, string, number | null]>) =>
  rows.reduce((f, [medicationKey, drugName, doseValue]) =>
    apply(f, { kind: 'medication', medicationKey, drugName, doseValue, doseUnit: doseValue === null ? null : 'mg' } as EditIn), file);
const screened = (file: RoadmapFile, answers: Partial<FileScreenings>): RoadmapFile => ({ ...file, screenings: { ...file.screenings, ...answers } });

/** A man, metric, 180 cm: ten years of monthly weight and blood pressure, quarterly LDL and HbA1c,
 *  a recent month of weights, the newest weight corrected, an LDL limit, a half-pair newest
 *  pressure, a weight dated after today, and an extra lab test with a limit. (PR 2481's) */
function decade(): RoadmapFile {
  let file = apply(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'male', birthYear: 1965, height: 180 } as EditIn);
  for (let m = 120; m >= 2; m--) {
    file = apply(file, { kind: 'add', metric: 'weight', value: 90 - m / 10, day: at(m * 30) });
    file = pressure(file, 120 + (m % 9), 75 + (m % 5), m * 30 + 1);
    if (m % 3 === 0) {
      file = apply(file, { kind: 'add', metric: 'ldl', value: 2 + (m % 7) / 10, day: at(m * 30 + 2) });
      file = apply(file, { kind: 'add', metric: 'hba1c', value: 36 + (m % 6), day: at(m * 30 + 3) });
    }
  }
  for (const ago of [20, 12, 6, 3]) file = apply(file, { kind: 'add', metric: 'weight', value: 80 + ago / 4, day: at(ago) });
  file = apply(file, { kind: 'correct', id: idOf(file, 'weight', at(3)), value: 79.2 });
  file = pressure(file, 131, 84, 5);
  file = pressure(file, 127, 80, 15);
  file = { ...file, measurements: [...file.measurements, { ...file.measurements.find((r) => r.metricType === 'systolic_bp')!, id: 'half-sys', value: 138, recordedAt: at(1) }] };
  file = raw(file, 'ldl', 1.5, at(10), '<');
  file = apply(file, { kind: 'add', metric: 'waist', value: 95, day: at(400) });
  file = apply(file, { kind: 'add', metric: 'waist', value: 92, day: at(8) });
  file = apply(file, { kind: 'correct', id: idOf(file, 'waist', at(8)), value: 93 });
  file = { ...file, measurements: [...file.measurements, { ...file.measurements.find((r) => r.metricType === 'weight')!, id: 'future-w', value: 78, recordedAt: at(-1) }] };
  file = apply(file, { kind: 'labAddName', name: 'Vitamin D', value: 60, unit: 'nmol/L', day: at(200) } as EditIn);
  file = apply(file, { kind: 'labAddName', name: 'Vitamin D', value: 75, unit: 'nmol/L', day: at(40) } as EditIn);
  return raw(file, file.labValues.at(-1)!.metricName, 30, at(9), '<');
}

/** A woman in US units, a few values each, a pressure whose bottom half is a limit. (PR 2481's) */
function sparseWoman(): RoadmapFile {
  let file = person({ sex: 'female', birthYear: 1980, height: 65 }, [], 'en-US');
  for (const [metric, a, b] of [['weight', 70, 68], ['ldl', 3.1, 2.8], ['hdl', 1.4, 1.5], ['triglycerides', 1.2, 1.0], ['lpa', 40, 45]] as const) {
    file = apply(file, { kind: 'add', metric, value: a, day: at(90) });
    file = apply(file, { kind: 'add', metric, value: b, day: at(4) });
  }
  file = pressure(pressure(pressure(file, 118, 72, 60), 122, 74, 2), 119, 73, 1);
  return { ...file, measurements: file.measurements.map((r) => (r.metricType === 'diastolic_bp' && r.recordedAt.startsWith(at(1)) ? { ...r, comparator: '<' as const } : r)) };
}

const man = (birthYear: number, values: ReadonlyArray<readonly [string, number, number]> = []) => person({ sex: 'male', birthYear, height: 178 }, values);
const woman = (birthYear: number, values: ReadonlyArray<readonly [string, number, number]> = []) => person({ sex: 'female', birthYear, height: 165 }, values);
const highLdl = [['weight', 84, 10], ['ldl', 4.6, 10], ['hdl', 1.1, 10], ['hba1c', 38, 10]] as const;
const obese = [['weight', 98, 10], ['waist', 108, 10], ['hba1c', 44, 10], ['triglycerides', 2.4, 10]] as const;

export const RECORDS: Record<string, () => RoadmapFile> = {
  decade,
  sparseWoman,
  noSexNoHeight: () => person({ birthYear: 1970 }, [['weight', 82, 50], ['weight', 81, 7], ['ldl', 4.2, 30], ['apob', 1.1, 30]]),
  minor: () => pressure(person({ sex: 'male', birthYear: 2013, height: 160 }, [['weight', 55, 40], ['weight', 57, 6], ['ldl', 2.4, 6]]), 112, 70, 6),
  empty: () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
  noSexWithHeight: () => person({ birthYear: 1975, height: 170 }, [['weight', 75, 5], ['hdl', 0.9, 5], ['creatinine', 90, 5]]),
  noHeight: () => person({ sex: 'female', birthYear: 1972 }, [['weight', 70, 5], ['ldl', 3.9, 5]]),
  eighteenThisMonth: () => person({ sex: 'male', birthYear: 2008, birthMonth: 11, height: 175 }, [['weight', 70, 5], ['ldl', 4.0, 5]]),
  seventeenTurningNextMonth: () => person({ sex: 'male', birthYear: 2008, birthMonth: 12, height: 175 }, [['weight', 70, 5], ['ldl', 4.0, 5]]),
  apoBMarker: () => man(1968, [['weight', 85, 5], ['apob', 1.3, 5], ['ldl', 3.8, 5], ['total_cholesterol', 6.0, 5], ['hdl', 1.2, 5]]),
  nonHdlMarker: () => woman(1966, [['weight', 66, 5], ['total_cholesterol', 6.4, 5], ['hdl', 1.3, 5]]),
  ldlOnlyUs: () => person({ sex: 'male', birthYear: 1970, height: 70 }, [['weight', 190, 5], ['ldl', 160, 5]], 'en-US'),
  diabetesRange: () => man(1962, [['weight', 92, 5], ['hba1c', 54, 5], ['creatinine', 110, 5]]),
  prediabetesRange: () => woman(1975, [['weight', 74, 5], ['hba1c', 42, 5]]),
  raisedPsa: () => screened(man(1964, [['weight', 80, 5], ['psa', 5.2, 20]]), { prostateDiscussion: 'will_screen' }),
  woman30: () => woman(1996, [['weight', 60, 5]]),
  woman45Screened: () => screened(woman(1981, [['weight', 64, 5]]), { cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2023-04', breastFrequency: 'not_yet_started' }),
  woman52Screened: () => screened(woman(1974, [['weight', 68, 5]]), {
    colorectalMethod: 'fit_annual', colorectalLastDate: '2025-02', breastFrequency: 'biennial', breastLastDate: '2024-09',
    cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2021-01', endometrialDiscussion: 'not_yet',
  }),
  woman66Dexa: () => screened(woman(1960, [['weight', 58, 5]]), { dexaScreening: 'dexa_scan', dexaLastDate: '2023-03', dexaResult: 'osteopenia' }),
  manSmoker58: () => screened(man(1968, [['weight', 88, 5]]), { lungSmokingHistory: 'former_smoker', lungPackYears: 30, lungScreening: 'not_yet_started', colorectalMethod: 'not_yet_started' }),
  man77: () => man(1949, [['weight', 76, 5]]),
  lipidNoMeds: () => man(1966, [...highLdl]),
  lipidStatin: () => meds(man(1966, [...highLdl]), [['statin', 'atorvastatin', 20]]),
  lipidStatinEzetimibe: () => meds(man(1966, [...highLdl]), [['statin', 'rosuvastatin', 40], ['statin_escalation', 'not_tolerated', null], ['ezetimibe', 'yes', null]]),
  lipidPcsk9: () => meds(man(1966, [...highLdl]), [['statin', 'not_tolerated', null], ['ezetimibe', 'not_tolerated', null], ['bempedoic_acid', 'not_tolerated', null], ['pcsk9i', 'yes', null]]),
  weightNoMeds: () => woman(1970, [...obese]),
  weightGlp1: () => meds(woman(1970, [...obese]), [['glp1', 'semaglutide', 1], ['glp1_escalation', 'not_yet', null]]),
  weightSglt2: () => meds(woman(1970, [...obese]), [['glp1', 'no', null], ['sglt2i', 'not_tolerated', null], ['metformin', 'none', null]]),
  // Listed drugs with doses, so the dose questions show while the weight trigger is on (SH-PLAN-3).
  weightGlp1Sglt2Doses: () => meds(woman(1970, [...obese]), [['glp1', 'semaglutide_injection', 2.4], ['glp1_escalation', 'not_tolerated', null], ['sglt2i', 'empagliflozin', 10]]),
  outOfRange: () => raw(raw(man(1970, [['weight', 80, 30], ['ldl', 3.0, 30]]), 'weight', 400, at(2)), 'ldl', 40, at(2)),
  handEditedSex: () => { const file = man(1966, [...highLdl]); return { ...file, profile: { ...file.profile, sex: 'Male' as unknown as 'male' } }; },
  birthYear1893: () => { const file = screened(woman(1970, [['weight', 62, 5]]), { breastFrequency: 'annual', breastLastDate: '2019-05', dexaScreening: 'dexa_scan', dexaLastDate: '2019-05' }); return { ...file, profile: { ...file.profile, birthYear: 1893 } }; },
  birthMonth13: () => { const file = screened(woman(1976, [['weight', 62, 5]]), { breastFrequency: 'annual', breastLastDate: '2019-05', dexaScreening: 'dexa_scan', dexaLastDate: '2019-05' }); return { ...file, profile: { ...file.profile, birthMonth: 13 } }; },
  labEgfrNewer: () => apply(man(1958, [['weight', 82, 5], ['creatinine', 130, 60]]), { kind: 'labAddName', name: 'eGFR', value: 48, unit: 'mL/min/1.73m²', day: at(20) } as EditIn),
  creatinineNewer: () => apply(man(1958, [['weight', 82, 5], ['creatinine', 130, 6]]), { kind: 'labAddName', name: 'eGFR', value: 48, unit: 'mL/min/1.73m²', day: at(20) } as EditIn),
  alcoholDrinks: () => apply(woman(1970, [...obese]), { kind: 'alcohol', alcohol: 'drinks' } as EditIn),
  swappedPressure: () => raw(raw(pressure(man(1970, [['weight', 80, 5]]), 124, 82, 30), 'systolic_bp', 70, at(3)), 'diastolic_bp', 90, at(3)),
};
