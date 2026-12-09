// The synthetic records the plan characterisation feeds the web and the iPhone engine (US-30 AC9).
// The shared builders (NOW, at, apply, decade, sparseWoman) are my-data-records.fixture.ts's; the
// rest add what the plan turns on: sex, age bounds, height, each lipid marker, glucose
// ranges, a raised PSA, each screening's ages, the medicine steps, both unit systems, stored values the
// plan refuses. Built through the iPhone engine's own edits; rows an import would leave are pushed raw.
import type { Comparator } from '@roadmap/health-core/lab-limits';
import type { FileScreenings, RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { newRecord } from '../../../ios/engine/my-data';
import { upsertMedication } from '../../../packages/health-core/src/state-edits';
import { isEscalationKey } from '../../../packages/health-core/src/upsert-schemas';
import { NOW, apply, at, decade, sparseWoman, type EditIn } from './my-data-records.fixture';

export { NOW, at };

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
// A step-up answer is the web's own question: the iPhone's record form does not ask it (US-77), so it is written
// with the web's shared write.
const meds = (file: RoadmapFile, rows: ReadonlyArray<readonly [string, string, number | null]>) =>
  rows.reduce((f, [medicationKey, drugName, doseValue]) => (isEscalationKey(medicationKey)
    ? upsertMedication(f, { medicationKey, drugName, doseValue, doseUnit: doseValue === null ? null : 'mg' }, NOW).file
    : apply(f, { kind: 'medication', medicationKey, drugName, doseValue, doseUnit: doseValue === null ? null : 'mg' } as EditIn)), file);
const screened = (file: RoadmapFile, answers: Partial<FileScreenings>): RoadmapFile => ({ ...file, screenings: { ...file.screenings, ...answers } });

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
