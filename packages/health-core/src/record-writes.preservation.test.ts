/**
 * US-77 AC1: the record profile's writes keep every field they do not write.
 * Two full records (record-preservation.fixtures.ts) go through each write the
 * record profile makes: the plain medicine save, the answer-only screening and
 * follow-up saves (record-writes.ts), updateProfile, appendMeasurement,
 * correctValue and the chat edit's apply path. Every path of the file that
 * changed must be one the write names; everything else comes out deeply
 * equal. The escalation reset on a new statin or GLP-1 drug or dose
 * (`chatMedicationChange`, medication-change.ts), on the record save and the
 * chat edit alike, is the one change beyond the written field, and it is
 * named below.
 *
 * Each case also computes the full plan before and after, and pins the
 * difference, so a write that moves the plan is listed here, not hidden.
 */
import { describe, expect, it } from 'vitest';
import type { ProposedMedicationEdit } from './chat-edits';
import { chatMedicationChange } from './chat-edits-apply';
import { screeningWrites } from './input-form';
import { computePlan, type Plan } from './plan';
import { updateProfile } from './profile-edits';
import { appendMeasurement, correctValue } from './record-edits';
import { screeningFieldName } from './file-inputs';
import { NOW, RECORDS } from './record-preservation.fixtures';
import { RECORD_DRUG_KEYS, saveRecordFollowup, saveRecordMedication, saveRecordScreening } from './record-writes';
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

/** The paths one screening answer may change: the answer, its stamp and the singleton's clock. */
const screeningPaths = (...keys: string[]) => [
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
 * The one allowed change beyond the written field: a record save or a chat
 * edit that changes a statin or GLP-1 drug or dose resets that drug's held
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
 * The full plan's difference, by suggestion id and reminder category, then any other leaf path. Left out: the
 * record's own values the plan carries back (`inputs`, `currentRows`, `medications`, `screenings`), which move
 * with the written field; the record's diff above already holds every other field still.
 */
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
  const strip = (p: Plan) => ({ ...p, results: { ...p.results, suggestions: [] }, due: [], inputs: {}, currentRows: [], medications: {}, screenings: {} });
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
  /** Every path the write may change. */
  allowed: (file: RoadmapFile) => string[];
  /** What the caller reads back: the written fields hold the new values. */
  reads: (after: RoadmapFile, before: RoadmapFile) => void;
  /** The full plan's difference, pinned. */
  plan: string[];
  /** A screening answer through the web form's own path (screeningWrites, with its clears), and how the full
   *  plan after it differs from the plan after the record write, pinned: a stale answer the plan reads shows here.
   *  `kept`: the answers the web form clears and the record write keeps. */
  web?: { write: (file: RoadmapFile) => RoadmapFile; kept: string[]; plan: string[] };
}

/** The web form's write of each answer in turn, with the clears screeningWrites adds. */
const webWrites = (...answers: Array<[string, string]>) => (file: RoadmapFile) => answers.reduce(
  (f, [key, value]) => screeningWrites(f.screenings, key, value).reduce((g, [k, v]) => setScreening(g, k, v, NOW), f), file);

const ok = <T extends { ok: true; file: RoadmapFile } | { ok: false }>(r: T): RoadmapFile => {
  if (!r.ok) throw new Error(`write refused: ${JSON.stringify(r)}`);
  return r.file;
};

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
    name: 'medicine: statin saved unchanged keeps its escalation answer',
    record: 'male',
    write: (f) => saveRecordMedication(f, { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 40, doseUnit: 'mg' }, NOW).file,
    allowed: (f) => ['meta.updatedAt', `medications[${at(f, 'statin')}].updatedAt`, `medications[${at(f, 'statin')}].lamport`],
    reads: (a, b) => {
      expect(a.medications.find((m) => m.medicationKey === 'statin_escalation')).toEqual(b.medications.find((m) => m.medicationKey === 'statin_escalation'));
      expect(a.medicationHistory).toEqual(b.medicationHistory);
    },
    plan: [],
  },
  {
    name: 'medicine: a new drug row',
    record: 'male',
    write: (f) => saveRecordMedication(f, { medicationKey: 'sglt2i', drugName: 'empagliflozin', doseValue: 10, doseUnit: 'mg' }, NOW).file,
    allowed: (f) => medicationPaths(f, 'sglt2i'),
    reads: (a) => expect(a.medications.at(-1)).toMatchObject({ medicationKey: 'sglt2i', drugName: 'empagliflozin', lamport: 0 }),
    plan: ['suggestion removed: weight-med-sglt2i'],
  },
  {
    name: 'screening: colorectal "not yet started" keeps the date and the follow-up chain',
    record: 'male',
    write: (f) => saveRecordScreening(f, 'colorectal_method', 'not_yet_started', NOW),
    web: { write: webWrites(['colorectal_method', 'not_yet_started']), kept: ['colorectalLastDate', 'colorectalResult', 'colorectalFollowupStatus', 'colorectalFollowupDate', 'colorectalFollowupIntervalYears'], plan: [] },
    allowed: () => screeningPaths('colorectal_method'),
    reads: (a, b) => {
      expect(a.screenings.colorectalMethod).toBe('not_yet_started');
      expect(a.screenings.colorectalFollowupIntervalYears).toBe(b.screenings.colorectalFollowupIntervalYears);
    },
    plan: [
      'suggestion removed: screening-colorectal-followup',
      'suggestion added: screening-colorectal',
      'due removed: screening_colorectal',
    ],
  },
  {
    name: 'screening: "never smoked" keeps pack-years and the lung chain',
    record: 'male',
    write: (f) => saveRecordScreening(f, 'lung_smoking_history', 'never_smoked', NOW),
    web: { write: webWrites(['lung_smoking_history', 'never_smoked']), kept: ['lungPackYears', 'lungScreening', 'lungLastDate', 'lungResult', 'lungFollowupStatus', 'lungFollowupDate'], plan: [] },
    allowed: () => screeningPaths('lung_smoking_history'),
    reads: (a) => expect(a.screenings).toMatchObject({ lungSmokingHistory: 'never_smoked', lungPackYears: 30, lungFollowupStatus: 'scheduled' }),
    plan: ['suggestion removed: screening-lung-followup', 'due removed: screening_lung'],
  },
  {
    name: 'screening: a result that opens no follow-up keeps the follow-up',
    record: 'female',
    write: (f) => saveRecordScreening(f, 'breast_result', 'normal', NOW),
    web: { write: webWrites(['breast_result', 'normal']), kept: ['breastFollowupStatus', 'breastFollowupDate'], plan: [] },
    allowed: () => screeningPaths('breast_result'),
    reads: (a) => expect(a.screenings).toMatchObject({ breastResult: 'normal', breastFollowupStatus: 'scheduled', breastFollowupDate: '2027-02' }),
    plan: [
      'suggestion removed: screening-breast-followup',
      'suggestion added: screening-breast-upcoming',
      'due changed: screening_breast (dueAt)',
    ],
  },
  {
    name: 'screening: DEXA answered "not yet started" keeps its chain',
    record: 'male',
    write: (f) => saveRecordScreening(f, 'dexa_screening', 'not_yet_started', NOW),
    web: { write: webWrites(['dexa_screening', 'not_yet_started']), kept: ['dexaLastDate', 'dexaResult', 'dexaFollowupStatus'], plan: [] },
    allowed: () => screeningPaths('dexa_screening'),
    reads: (a) => expect(a.screenings).toMatchObject({ dexaScreening: 'not_yet_started', dexaResult: 'osteoporosis' }),
    plan: [
      'suggestion removed: screening-dexa-followup',
      'suggestion added: screening-dexa',
      'due removed: screening_dexa',
    ],
  },
  {
    name: 'screening: PSA discussion answer keeps the PSA history',
    record: 'male',
    write: (f) => saveRecordScreening(f, 'prostate_discussion', 'elected_not_to', NOW),
    web: { write: webWrites(['prostate_discussion', 'elected_not_to']), kept: [], plan: [] },
    allowed: () => screeningPaths('prostate_discussion'),
    reads: (a, b) => {
      expect(a.screenings.prostateDiscussion).toBe('elected_not_to');
      expect(a.labValues).toEqual(b.labValues);
    },
    plan: ['suggestion removed: screening-prostate-overdue', 'suggestion added: screening-prostate-repeat'],
  },
  {
    name: 'follow-up: "not organised" keeps the stored date',
    record: 'male',
    write: (f) => saveRecordFollowup(f, 'colorectal', { status: 'not_organized' }, NOW),
    web: { write: webWrites(['colorectal_followup_status', 'not_organized']), kept: ['colorectalFollowupDate', 'colorectalFollowupIntervalYears'], plan: [] },
    allowed: () => screeningPaths('colorectal_followup_status'),
    reads: (a) => expect(a.screenings).toMatchObject({ colorectalFollowupStatus: 'not_organized', colorectalFollowupDate: '2022-01' }),
    plan: [
      'suggestion changed: screening-colorectal-followup (priority, title, description)',
      'due changed: screening_colorectal (dueAt)',
    ],
  },
  {
    name: 'follow-up: completed writes the status, then the date',
    record: 'female',
    write: (f) => saveRecordFollowup(f, 'breast', { status: 'completed', date: '2026-11' }, NOW),
    web: { write: webWrites(['breast_followup_status', 'completed'], ['breast_followup_date', '2026-11']), kept: [], plan: [] },
    allowed: () => screeningPaths('breast_followup_status', 'breast_followup_date'),
    reads: (a) => expect(a.screenings).toMatchObject({ breastFollowupStatus: 'completed', breastFollowupDate: '2026-11' }),
    plan: [
      'suggestion changed: screening-breast-followup (title, description)',
      'due changed: screening_breast (dueAt)',
    ],
  },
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

describe('US-77 AC1: record writes keep every field they do not write', () => {
  it.each(CASES)('$name', (c) => {
    const before = RECORDS[c.record]();
    const frozen = structuredClone(before);
    const after = c.write(before);

    expect(before, 'the file passed in is never mutated').toEqual(frozen);
    c.reads(after, before);
    const allowed = new Set(c.allowed(before));
    const changed = changedPaths(before, after);
    expect(changed.filter((p) => !allowed.has(p)), 'changed beyond the write').toEqual([]);
    expect(changed.length, 'the write changed the record').toBeGreaterThan(0);

    const now = new Date(NOW);
    const afterPlan = computePlan(after, now);
    const plan = planChanges(computePlan(before, now), afterPlan);
    if (plan.length) console.info(`[US-77 AC1] plan difference, ${c.record}, ${c.name}:\n  ${plan.join('\n  ')}`);
    expect(plan).toEqual(c.plan);

    if (!c.web) return;
    const web = c.web.write(before);
    expect(changedPaths(web.screenings, after.screenings).filter((p) => !/^(fieldStamps|updatedAt|lamport)/.test(p))).toEqual(c.web.kept);
    const vsWeb = planChanges(computePlan(web, now), afterPlan);
    if (vsWeb.length) console.info(`[US-77 AC1] plan after the web form's write vs after the record write, ${c.record}, ${c.name}:\n  ${vsWeb.join('\n  ')}`);
    expect(vsWeb).toEqual(c.web.plan);
  });

  it('a statin switch gives the same full plan through the record save and the chat edit', () => {
    const f = RECORDS.male();
    const now = new Date(NOW);
    expect(computePlan(saveRecordMedication(f, STATIN_SWITCH, NOW).file, now)).toEqual(computePlan(applyChatMedication(f, { kind: 'medication', ...STATIN_SWITCH }), now));
  });

  it('the record form lists the seven drugs', () => {
    expect(RECORD_DRUG_KEYS).toEqual(['statin', 'ezetimibe', 'pcsk9i', 'bempedoic_acid', 'glp1', 'sglt2i', 'metformin']);
  });

  it('an escalation key writes nothing', () => {
    const f = RECORDS.male();
    const out = saveRecordMedication(f, { medicationKey: 'statin_escalation' as 'statin', drugName: 'not_yet', doseValue: null, doseUnit: null }, NOW);
    expect(out).toEqual({ file: f, changeType: null });
  });

  it('a screening with no follow-up writes nothing', () => {
    const f = RECORDS.female();
    expect(saveRecordFollowup(f, 'endometrial', { status: 'scheduled', date: '2027-01' }, NOW)).toBe(f);
  });
});
