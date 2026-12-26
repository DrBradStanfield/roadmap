/**
 * US-77 AC1: a record write changes only the field it answers and the fields
 * the full form's own rules reset or clear with it; every other field comes
 * out deeply equal. Two full records (record-preservation.fixtures.ts) go
 * through each write the record profile makes: the medicine save and the
 * screening save (record-writes.ts), updateProfile, appendMeasurement,
 * correctValue and the chat edit's apply path.
 *
 * The rules a write may apply beyond its field, each named below:
 *  - a new statin or GLP-1 drug or dose resets that drug's held escalation
 *    answer to 'not_yet' (`chatMedicationChange`), on the record save and the
 *    chat edit alike;
 *  - a screening answer clears what the full form's `screeningWrites` clears
 *    with it. Each screening case, single answers and chains alike, runs the
 *    full form's own path too and expects the same file, the same full plan,
 *    the same reminder schedule and the same follow-up kinds.
 *
 * Each case also pins the full plan's difference before and after.
 */
import { rawDose } from './mappings';
import { describe, expect, it } from 'vitest';
import type { ProposedMedicationEdit } from './chat-edits';
import { chatMedicationChange } from './chat-edits-apply';
import { screeningFieldName } from './file-inputs';
import { screeningWrites } from './input-form';
import { computePlan, derivePlanInputs, type Plan } from './plan';
import { updateProfile } from './profile-edits';
import { appendMeasurement, correctValue } from './record-edits';
import { NOW, RECORDS } from './record-preservation.fixtures';
import { RECORD_DRUG_KEYS, saveRecordMedication, saveRecordScreening } from './record-writes';
import { computeReminderSchedule, followupKinds } from './reminder-schedule';
import type { RoadmapFile } from './roadmap-file';
import { setScreening, upsertMedication } from './state-edits';

/** Every leaf path where `a` and `b` differ; a key or element on one side only is one path. */
function changedPaths(a: unknown, b: unknown, path = ''): string[] {
  if (Object.is(a, b)) return [];
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return [path];
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Array.isArray(a)
    ? Array.from({ length: Math.max(a.length, (b as unknown[]).length) }, (_, i) => String(i))
    : [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.flatMap((k) => {
    const sub = Array.isArray(a) ? `${path}[${k}]` : path ? `${path}.${k}` : k;
    return k in x !== k in y ? [sub] : changedPaths(x[k], y[k], sub);
  });
}

const at = (file: RoadmapFile, key: string) => file.medications.findIndex((m) => m.medicationKey === key);
const now = new Date(NOW);

/** The paths screening answers may change: each answer, its stamp and the singleton's clock. */
const screeningPaths = (keys: string[]) => [
  'meta.updatedAt', 'screenings.updatedAt', 'screenings.lamport',
  ...keys.map(screeningFieldName).flatMap((k) => [`screenings.${k}`, `screenings.fieldStamps.${k}.updatedAt`, `screenings.fieldStamps.${k}.lamport`]),
];
/** The paths one medication save may change: its row's fields and clock, or a new row, and one history row. */
const medicationPaths = (file: RoadmapFile, key: string) => {
  const i = at(file, key);
  const row = i === -1 ? [`medications[${file.medications.length}]`]
    : ['drugName', 'doseValue', 'doseUnit', 'updatedAt', 'lamport'].map((f) => `medications[${i}].${f}`);
  return ['meta.updatedAt', ...row, `medicationHistory[${file.medicationHistory.length}]`];
};
/**
 * The named change beyond the written field: a record save or a chat edit
 * that changes a statin or GLP-1 drug or dose resets that drug's held
 * escalation answer to 'not_yet' (`chatMedicationChange`). Writes no history
 * row (US-06 AC11).
 */
const escalationReset = (file: RoadmapFile, escalationKey: string) =>
  ['drugName', 'updatedAt', 'lamport'].map((f) => `medications[${at(file, escalationKey)}].${f}`);

/**
 * One chat medication edit, applied as both clients apply it: health-core's rule (`chatMedicationChange`), then the
 * reset when an answer is held, then the edit, each through `upsertMedication` (the iPhone engine's medicationPart,
 * ios/engine/chat-edits.ts, which health-core's typecheck cannot import; the web's ChatEdits.tsx writes the same rows).
 * Known limit: this is a copy of the clients' sequence, so a client that drifts from it is not caught here.
 */
function applyChatMedication(file: RoadmapFile, edit: ProposedMedicationEdit): RoadmapFile {
  const { reset } = chatMedicationChange(edit, file.medications, new Set([edit.medicationKey]));
  const held = reset && file.medications.some((m) => m.medicationKey === reset && m.drugName !== 'not_yet');
  const next = held ? upsertMedication(file, { medicationKey: reset, drugName: 'not_yet', doseValue: null, doseUnit: null }, NOW).file : file;
  return upsertMedication(next, { medicationKey: edit.medicationKey, drugName: edit.drugName, doseValue: edit.doseValue, doseUnit: edit.doseUnit }, NOW).file;
}

/**
 * The full form's path for screening answers, as the iPhone engine's screening door takes it
 * (ios/engine/my-data-forms.ts): `screeningWrites` over the plan's answers, each write through `setScreening`.
 * `keys`: every key it wrote, the answers and their clears.
 */
function fullFormPath(file: RoadmapFile, answers: Array<[string, string]>): { file: RoadmapFile; keys: string[] } {
  const keys: string[] = [];
  const out = answers.reduce((f, [key, value]) => {
    const writes = screeningWrites(derivePlanInputs(f, rawDose, now).screenings, key, value);
    keys.push(...writes.map(([k]) => k));
    return writes.reduce((g, [k, v]) => setScreening(g, k, v, NOW), f);
  }, file);
  return { file: out, keys };
}

/** The full plan's difference, by suggestion id and reminder category, then any other leaf path. Left out: the
 *  record's own values the plan carries back (`inputs`, `currentRows`, `medications`), which move with the written
 *  field. The plan's `screenings` stay in, so every answer a write changes or clears is listed. */
function planChanges(before: Plan, after: Plan): string[] {
  const keyed = <T>(label: string, a: T[], b: T[], key: (r: T) => string) => {
    const [x, y] = [new Map(a.map((r) => [key(r), r])), new Map(b.map((r) => [key(r), r]))];
    return [...new Set([...x.keys(), ...y.keys()])].flatMap((k) => {
      if (!x.has(k)) return [`${label} added: ${k}`];
      if (!y.has(k)) return [`${label} removed: ${k}`];
      const paths = changedPaths(x.get(k), y.get(k));
      return paths.length ? [`${label} changed: ${k} (${paths.join(', ')})`] : [];
    });
  };
  const strip = (p: Plan) => ({ ...p, results: { ...p.results, suggestions: [] }, due: [], inputs: {}, currentRows: [], medications: {} });
  return [
    ...keyed('suggestion', before.results.suggestions, after.results.suggestions, (s) => s.id),
    ...keyed('due', before.due, after.due, (d) => d.category),
    ...changedPaths(strip(before), strip(after)),
  ];
}

interface Case {
  name: string;
  record: keyof typeof RECORDS;
  write: (file: RoadmapFile) => RoadmapFile;
  /** Every path the write may change. A screening case's are the keys the full form's path writes. */
  allowed?: (file: RoadmapFile) => string[];
  /** What the caller reads back. */
  reads: (after: RoadmapFile, before: RoadmapFile) => void;
  /** The full plan's difference, pinned. */
  plan: string[];
  /** Screening answers in order: the full form's path must give the same file. */
  answers?: Array<[string, string]>;
}

/** A screening case: the answers through the record save, one after another. */
const screening = (name: string, record: Case['record'], answers: Array<[string, string]>, reads: Case['reads'], plan: string[]): Case => ({
  name, record, answers, reads, plan,
  write: (f) => answers.reduce((g, [k, v]) => saveRecordScreening(g, k, v, NOW), f),
});

const ok = <T extends { ok: true; file: RoadmapFile } | { ok: false }>(r: T): RoadmapFile => {
  if (!r.ok) throw new Error(`write refused: ${JSON.stringify(r)}`);
  return r.file;
};
const cleared = (v: unknown) => v === '' || v === null || v === undefined;

const STATIN_SWITCH = { medicationKey: 'statin', drugName: 'rosuvastatin', doseValue: 20, doseUnit: 'mg' } as const;

const CASES: Case[] = [
  {
    name: 'medicine: statin switched resets its escalation answer (the named change)',
    record: 'male',
    write: (f) => saveRecordMedication(f, STATIN_SWITCH, NOW).file,
    allowed: (f) => [...medicationPaths(f, 'statin'), ...escalationReset(f, 'statin_escalation')],
    reads: (a) => {
      expect(a.medications.find((m) => m.medicationKey === 'statin')).toMatchObject({ drugName: 'rosuvastatin', doseValue: 20 });
      expect(a.medications.find((m) => m.medicationKey === 'statin_escalation')?.drugName).toBe('not_yet');
      expect(a.medicationHistory.at(-1)).toMatchObject({ medicationKey: 'statin', changeType: 'switched' });
    },
    plan: ['suggestion removed: med-pcsk9i', 'suggestion added: med-statin-increase'],
  },
  {
    name: 'medicine: GLP-1 dose changed resets its escalation answer (the named change)',
    record: 'female',
    write: (f) => saveRecordMedication(f, { medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue: 2.4, doseUnit: 'mg' }, NOW).file,
    allowed: (f) => [...medicationPaths(f, 'glp1'), ...escalationReset(f, 'glp1_escalation')],
    reads: (a) => {
      expect(a.medications.find((m) => m.medicationKey === 'glp1')?.doseValue).toBe(2.4);
      expect(a.medications.find((m) => m.medicationKey === 'glp1_escalation')?.drugName).toBe('not_yet');
    },
    plan: ['suggestion removed: weight-med-sglt2i', 'suggestion added: weight-med-glp1-switch'],
  },
  {
    name: 'medicine: a new drug row',
    record: 'male',
    write: (f) => saveRecordMedication(f, { medicationKey: 'sglt2i', drugName: 'empagliflozin', doseValue: 10, doseUnit: 'mg' }, NOW).file,
    allowed: (f) => medicationPaths(f, 'sglt2i'),
    reads: (a) => expect(a.medications.at(-1)).toMatchObject({ medicationKey: 'sglt2i', drugName: 'empagliflozin', lamport: 0 }),
    plan: ['suggestion removed: weight-med-sglt2i'],
  },
  screening('screening: colorectal "not yet started" clears the date and the follow-up chain', 'male',
    [['colorectal_method', 'not_yet_started']],
    (a) => expect([a.screenings.colorectalLastDate, a.screenings.colorectalResult, a.screenings.colorectalFollowupIntervalYears].every(cleared)).toBe(true),
    [
      'suggestion removed: screening-colorectal-followup',
      'suggestion added: screening-colorectal',
      'due removed: screening_colorectal',
      'screenings.colorectalMethod',
      'screenings.colorectalLastDate',
      'screenings.colorectalResult',
      'screenings.colorectalFollowupStatus',
      'screenings.colorectalFollowupDate',
      'screenings.colorectalFollowupIntervalYears',
    ]),
  screening('screening: "never smoked" clears pack-years and the lung chain', 'male',
    [['lung_smoking_history', 'never_smoked']],
    (a) => expect([a.screenings.lungPackYears, a.screenings.lungResult, a.screenings.lungFollowupStatus].every(cleared)).toBe(true),
    [
      'suggestion removed: screening-lung-followup',
      'due removed: screening_lung',
      'screenings.lungSmokingHistory',
      'screenings.lungPackYears',
      'screenings.lungScreening',
      'screenings.lungLastDate',
      'screenings.lungResult',
      'screenings.lungFollowupStatus',
      'screenings.lungFollowupDate',
    ]),
  screening('screening: a result that opens no follow-up clears the follow-up', 'female',
    [['breast_result', 'normal']],
    (a) => expect([a.screenings.breastFollowupStatus, a.screenings.breastFollowupDate].every(cleared)).toBe(true),
    [
      'suggestion removed: screening-breast-followup',
      'suggestion added: screening-breast-upcoming',
      'due changed: screening_breast (dueAt)',
      'screenings.breastResult',
      'screenings.breastFollowupStatus',
      'screenings.breastFollowupDate',
    ]),
  screening('screening: DEXA answered "not yet started" clears its chain', 'male',
    [['dexa_screening', 'not_yet_started']],
    (a) => expect([a.screenings.dexaLastDate, a.screenings.dexaResult, a.screenings.dexaFollowupStatus].every(cleared)).toBe(true),
    [
      'suggestion removed: screening-dexa-followup',
      'suggestion added: screening-dexa',
      'due removed: screening_dexa',
      'screenings.dexaScreening',
      'screenings.dexaLastDate',
      'screenings.dexaResult',
      'screenings.dexaFollowupStatus',
    ]),
  screening('screening: PSA discussion answer keeps the PSA history', 'male',
    [['prostate_discussion', 'elected_not_to']],
    (a, b) => {
      expect(a.screenings.prostateDiscussion).toBe('elected_not_to');
      expect(a.labValues).toEqual(b.labValues);
    },
    [
      'suggestion removed: screening-prostate-overdue',
      'suggestion added: screening-prostate-repeat',
      'screenings.prostateDiscussion',
    ]),
  screening('follow-up: "not organised" clears the date and the interval', 'male',
    [['colorectal_followup_status', 'not_organized']],
    (a) => expect([a.screenings.colorectalFollowupDate, a.screenings.colorectalFollowupIntervalYears].every(cleared)).toBe(true),
    [
      'suggestion changed: screening-colorectal-followup (priority, title, description)',
      'due changed: screening_colorectal (dueAt)',
      'screenings.colorectalFollowupStatus',
      'screenings.colorectalFollowupDate',
      'screenings.colorectalFollowupIntervalYears',
    ]),
  screening('follow-up: completed, then its date', 'female',
    [['breast_followup_status', 'completed'], ['breast_followup_date', '2026-11']],
    (a) => expect(a.screenings).toMatchObject({ breastFollowupStatus: 'completed', breastFollowupDate: '2026-11' }),
    [
      'suggestion changed: screening-breast-followup (title, description)',
      'due changed: screening_breast (dueAt)',
      'screenings.breastFollowupStatus',
      'screenings.breastFollowupDate',
    ]),
  // Chains: answers given one after another, each read against the record the last one left.
  screening('chain: breast normal, a new mammogram, then abnormal opens a fresh follow-up', 'female',
    [['breast_result', 'normal'], ['breast_last_date', '2026-10'], ['breast_result', 'abnormal']],
    (a) => {
      expect(a.screenings.breastResult).toBe('abnormal');
      expect([a.screenings.breastFollowupStatus, a.screenings.breastFollowupDate].every(cleared)).toBe(true);
    },
    [
      'suggestion changed: screening-breast-followup (priority, title, description)',
      'due changed: screening_breast (dueAt)',
      'screenings.breastLastDate',
      'screenings.breastFollowupStatus',
      'screenings.breastFollowupDate',
    ]),
  screening('chain: colorectal reopened by a new abnormal colonoscopy', 'male',
    [['colorectal_last_date', '2026-11'], ['colorectal_result', 'abnormal']],
    (a) => expect([a.screenings.colorectalFollowupStatus, a.screenings.colorectalFollowupDate, a.screenings.colorectalFollowupIntervalYears].every(cleared)).toBe(true),
    [
      'suggestion changed: screening-colorectal-followup (priority, title, description)',
      'due changed: screening_colorectal (dueAt)',
      'screenings.colorectalLastDate',
      'screenings.colorectalFollowupStatus',
      'screenings.colorectalFollowupDate',
      'screenings.colorectalFollowupIntervalYears',
    ]),
  screening('chain: colorectal method switched clears the report\'s interval', 'male',
    [['colorectal_method', 'fit_annual']],
    (a) => expect(cleared(a.screenings.colorectalFollowupIntervalYears)).toBe(true),
    [
      'due changed: screening_colorectal (label)',
      'screenings.colorectalMethod',
      'screenings.colorectalFollowupIntervalYears',
    ]),
  screening('chain: follow-up not organised, then completed with a new date', 'male',
    [['colorectal_followup_status', 'not_organized'], ['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2026-11']],
    (a) => {
      expect(a.screenings).toMatchObject({ colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2026-11' });
      expect(cleared(a.screenings.colorectalFollowupIntervalYears)).toBe(true);
    },
    [
      'suggestion changed: screening-colorectal-followup (priority, title, description)',
      'due changed: screening_colorectal (dueAt)',
      'screenings.colorectalFollowupDate',
      'screenings.colorectalFollowupIntervalYears',
    ]),
  screening('chain: never smoked, then former smoker brings back no lung chain', 'male',
    [['lung_smoking_history', 'never_smoked'], ['lung_smoking_history', 'former_smoker']],
    (a) => expect([a.screenings.lungPackYears, a.screenings.lungScreening, a.screenings.lungResult, a.screenings.lungFollowupDate].every(cleared)).toBe(true),
    [
      'suggestion removed: screening-lung-followup',
      'due removed: screening_lung',
      'screenings.lungPackYears',
      'screenings.lungScreening',
      'screenings.lungLastDate',
      'screenings.lungResult',
      'screenings.lungFollowupStatus',
      'screenings.lungFollowupDate',
    ]),
  screening('chain: DEXA not started, then the scan chosen again brings back no result', 'male',
    [['dexa_screening', 'not_yet_started'], ['dexa_screening', 'dexa_scan']],
    (a) => expect([a.screenings.dexaResult, a.screenings.dexaFollowupStatus].every(cleared)).toBe(true),
    [
      'suggestion removed: screening-dexa-followup',
      'suggestion added: screening-dexa-date',
      'due removed: screening_dexa',
      'screenings.dexaLastDate',
      'screenings.dexaResult',
      'screenings.dexaFollowupStatus',
    ]),
  screening('chain: a result with its last date cleared', 'female',
    [['breast_last_date', '']],
    (a) => expect(cleared(a.screenings.breastLastDate)).toBe(true),
    [
      'suggestion removed: screening-breast-followup',
      'suggestion added: screening-breast-date',
      'due removed: screening_breast',
      'screenings.breastLastDate',
    ]),
  {
    name: 'profile: height changed',
    record: 'female',
    write: (f) => {
      const out = updateProfile(f, { heightCm: 166 }, NOW);
      if (out.status !== 'ok' || !out.file) throw new Error(out.text);
      return out.file;
    },
    allowed: () => ['meta.updatedAt', 'profile.updatedAt', 'profile.lamport', 'profile.heightCm', 'profile.fieldStamps.heightCm.updatedAt', 'profile.fieldStamps.heightCm.lamport'],
    reads: (a) => expect(a.profile.heightCm).toBe(166),
    plan: [
      'suggestion changed: protein-target (title, description)',
      'suggestion changed: lpa-elevated (description)',
      'results.heightCm',
      'results.idealBodyWeight',
      'results.proteinTarget',
      'results.bmi',
      'results.waistToHeightRatio',
    ],
  },
  {
    name: 'value: a new weight appended',
    record: 'male',
    write: (f) => ok(appendMeasurement(f, { metricType: 'weight', value: 87, recordedAt: '2026-12-01', now: NOW, latestDay: '2026-12-09' })),
    allowed: (f) => ['meta.updatedAt', `measurements[${f.measurements.length}]`],
    reads: (a) => expect(a.measurements.at(-1)).toMatchObject({ metricType: 'weight', value: 87, status: 'active' }),
    plan: ['results.bmi'],
  },
  {
    name: 'value: the newest PSA corrected (a new row; the old one marked entered-in-error)',
    record: 'male',
    write: (f) => ok(correctValue(f, { id: 'l-psa-4', newValue: 4.1, now: NOW, latestDay: '2026-12-09' })),
    allowed: (f) => ['meta.updatedAt', `labValues[${f.labValues.findIndex((l) => l.id === 'l-psa-4')}].status`, `labValues[${f.labValues.length}]`],
    reads: (a) => {
      expect(a.labValues.find((l) => l.id === 'l-psa-4')?.status).toBe('entered-in-error');
      expect(a.labValues.at(-1)).toMatchObject({ metricName: 'psa', value: 4.1, correctsId: 'l-psa-4', status: 'active' });
    },
    plan: ['suggestion changed: screening-prostate-elevated (description)'],
  },
  {
    name: 'chat edit: statin switched resets its escalation answer (the named change)',
    record: 'male',
    write: (f) => applyChatMedication(f, { kind: 'medication', ...STATIN_SWITCH }),
    allowed: (f) => [...medicationPaths(f, 'statin'), ...escalationReset(f, 'statin_escalation')],
    reads: (a) => {
      expect(a.medications.find((m) => m.medicationKey === 'statin')?.drugName).toBe('rosuvastatin');
      expect(a.medications.find((m) => m.medicationKey === 'statin_escalation')?.drugName).toBe('not_yet');
    },
    plan: ['suggestion removed: med-pcsk9i', 'suggestion added: med-statin-increase'],
  },
];

describe('US-77 AC1: a record write changes only its field and what the full form\'s rules change with it', () => {
  it.each(CASES)('$name', (c) => {
    const before = RECORDS[c.record]();
    const frozen = structuredClone(before);
    const after = c.write(before);

    expect(before, 'the file passed in is never mutated').toEqual(frozen);
    c.reads(after, before);
    const full = c.answers && fullFormPath(before, c.answers);
    const allowed = new Set(full ? screeningPaths(full.keys) : c.allowed!(before));
    const changed = changedPaths(before, after);
    expect(changed.filter((p) => !allowed.has(p)), 'changed beyond the write and its rules').toEqual([]);
    expect(changed.length, 'the write changed the record').toBeGreaterThan(0);

    const afterPlan = computePlan(after, now);
    const plan = planChanges(computePlan(before, now), afterPlan);
    if (plan.length) console.info(`[US-77 AC1] plan difference, ${c.record}, ${c.name}:\n  ${plan.join('\n  ')}`);
    expect(plan).toEqual(c.plan);

    if (!full) return;
    expect(after, 'the same file as the full form\'s path').toEqual(full.file);
    expect(afterPlan).toEqual(computePlan(full.file, now));
    expect(computeReminderSchedule(after, now)).toEqual(computeReminderSchedule(full.file, now));
    expect(followupKinds(after, now)).toEqual(followupKinds(full.file, now));
  });

  it('a statin switch gives the same full plan through the record save and the chat edit', () => {
    const f = RECORDS.male();
    expect(computePlan(saveRecordMedication(f, STATIN_SWITCH, NOW).file, now)).toEqual(computePlan(applyChatMedication(f, { kind: 'medication', ...STATIN_SWITCH }), now));
  });

  it('a medicine save that matches the held row writes nothing', () => {
    const f = RECORDS.male();
    expect(saveRecordMedication(f, { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 40, doseUnit: 'mg' }, NOW)).toEqual({ file: f, changeType: null });
    // A unit change alone is a change.
    expect(saveRecordMedication(f, { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 40, doseUnit: 'g' }, NOW).file).not.toBe(f);
  });

  it('the record form lists the seven drugs', () => {
    expect(RECORD_DRUG_KEYS).toEqual(['statin', 'ezetimibe', 'pcsk9i', 'bempedoic_acid', 'glp1', 'sglt2i', 'metformin']);
  });

  it('an escalation key writes nothing', () => {
    const f = RECORDS.male();
    const out = saveRecordMedication(f, { medicationKey: 'statin_escalation' as 'statin', drugName: 'not_yet', doseValue: null, doseUnit: null }, NOW);
    expect(out).toEqual({ file: f, changeType: null });
  });
});
