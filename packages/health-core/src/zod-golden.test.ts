// The parse boundary's behaviour, pinned before the schemas moved from zod's classic build to its
// mini build (the shared engine's bundle size): every schema the browser bundles and the iPhone
// engine carry, and every function that parses with a schema of its own, gives the same accepts,
// refusals (message text included) and outputs as the golden written from the classic build.
// Rewrite the golden only for a deliberate change: ZOD_GOLDEN_WRITE=1 npx vitest run <this file>.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callResult, checkGolden, schemaTarget, type Target } from './zod-golden.test-helpers';
import {
  healthInputSchema, labImportPageSchema, labImportRequestSchema, measurementSchema, profileUpdateSchema,
  inputRangeFault, METRIC_TYPES, validateHealthInputs, getValidationErrors, zod3Message, fieldBounds,
} from './validation';
import { medicationSchema, screeningSchema, supplementSchema } from './upsert-schemas';
import { parseUnifiedResult } from './lab-extraction-parse';
import { updateProfile } from './profile-edits';
import { quantity, recordResults } from './health-records-fhir';
import { parseProposedEdit, medicationAnswerMisfit, EDITABLE_FIELDS } from './chat-edits';
import { readProposedEdits } from './chat-edits-apply';
import { uploadFailure } from './upload-failure';
import { ATTEST_PART, maybeText, NETWORK_FAILURE, PHONE_CHANGE, platform, UPLOAD_EFFECT, UPLOAD_EVENT, UPLOAD_EXTRACTION, UPLOAD_STATE } from './upload-schema';
import { labAnswer, labStreamAnswer } from './upload-answer';
import { classifyCopies, classifyIdentityRead, classifyTokenReply, type IdentityProvider } from './cloud-identity';
import { runRoadmap } from './run-roadmap';
import { buildChatContextJson } from './chat-context';
import { measurementValueFault } from './record-edits';
import { createEmptyFile } from './roadmap-file';

const NOW = '2026-06-15T12:00:00.000Z';
const args = (x: unknown) => (Array.isArray(x) ? x : [x]);
const call = (seeds: unknown[], fn: (...a: never[]) => unknown): Target => ({
  seeds: () => seeds,
  run: (x) => callResult(() => (fn as (...a: unknown[]) => unknown)(...args(x))),
});

const EXTRACTION = {
  classification: 'lab_report', reportDate: '2026-01-15',
  values: [{ metric: 'ldlC', valueSI: 3.4, displayValue: 3.4, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high', recordedAt: '2026-01-15' }],
  additionalValues: [{ name: 'Ferritin', value: 120, unit: 'ug/L', referenceLow: 30, referenceHigh: null }],
  unrecognized: ['x'], document: null, droppedValueCount: 0,
};
const MODEL_READ = {
  classification: 'lab_report', reportDate: '2026-01-15',
  values: [{ metric: 'ldlC', value: '3.4', unit: ' mmol/L ', confidence: 'high', question: null, recordedAt: '2026-01-15', printedMonth: ' Jan ', printedName: 'LDL  cholesterol' }],
  additionalValues: [{ name: ' Ferritin ', value: 120, unit: 'ug/L', referenceLow: 30, referenceHigh: '400', recordedAt: '2026-01-15T08:00:00Z', printedName: 'Ferritin' }],
  unrecognized: ['x'],
  document: { title: 'Report', documentDate: '2026-01-15', contentMarkdown: '# x', summary: 's', metadata: { a: 1 } },
};
const OBSERVATION = {
  resourceType: 'Observation', id: 'obs-1', meta: { versionId: '1', lastUpdated: '2026-01-15T00:00:00Z' }, status: 'final',
  code: { coding: [{ system: 'http://loinc.org', code: '2093-3' }] }, valueQuantity: { value: 5.1, unit: 'mmol/L', code: 'mmol/L', system: 'http://unitsofmeasure.org', comparator: '<' },
  effectiveDateTime: '2026-01-15', effectivePeriod: { start: '2026-01-14' }, issued: '2026-01-16T00:00:00Z',
  referenceRange: [{ low: { value: 1 }, high: { value: 5 } }],
};
const REPORT = {
  resourceType: 'DiagnosticReport', id: 'rep-1', meta: { versionId: '2' }, status: 'final', effectiveDateTime: '2026-01-15',
  issued: '2026-01-16', contained: [{ ...OBSERVATION, id: 'r1' }], result: [{ reference: '#r1' }],
};
/** A record with its JSON as an object, so each field of the Observation is a case; the run sends it as text. */
const fhir = (resourceType: string, obs: unknown) => ({ sourceId: 'src-1', resourceType, fhirVersion: '4.0.1', obs });
const inputs = { sex: 'male', birthYear: 1971, birthMonth: 3, heightCm: 175, weightKg: 80, waistCm: 90, systolicBp: 130, diastolicBp: 80, ldlC: 3.4, hba1c: 40, unitSystem: 'si' };

const targets: Record<string, Target> = {
  healthInputSchema: schemaTarget(healthInputSchema),
  'healthInputSchema+zod3Message': schemaTarget(healthInputSchema, { error: zod3Message }),
  measurementSchema: schemaTarget(measurementSchema),
  profileUpdateSchema: schemaTarget(profileUpdateSchema),
  labImportPageSchema: schemaTarget(labImportPageSchema),
  labImportRequestSchema: schemaTarget(labImportRequestSchema),
  medicationSchema: schemaTarget(medicationSchema),
  'medicationSchema+zod3Message': schemaTarget(medicationSchema, { error: zod3Message }),
  supplementSchema: schemaTarget(supplementSchema),
  'supplementSchema+zod3Message': schemaTarget(supplementSchema, { error: zod3Message }),
  screeningSchema: schemaTarget(screeningSchema),
  quantity: schemaTarget(quantity),
  maybeText: schemaTarget(maybeText),
  platform: schemaTarget(platform),
  ATTEST_PART: schemaTarget(ATTEST_PART),
  NETWORK_FAILURE: schemaTarget(NETWORK_FAILURE),
  UPLOAD_EXTRACTION: { ...schemaTarget(UPLOAD_EXTRACTION), seeds: () => [EXTRACTION] },
  UPLOAD_STATE: schemaTarget(UPLOAD_STATE),
  PHONE_CHANGE: schemaTarget(PHONE_CHANGE),
  UPLOAD_EVENT: schemaTarget(UPLOAD_EVENT),
  UPLOAD_EFFECT: schemaTarget(UPLOAD_EFFECT),
  validateHealthInputs: { schema: healthInputSchema, ...call([inputs, { ...inputs, systolicBp: 70, diastolicBp: 90, birthYear: 2026, birthMonth: 12 }], (data: unknown) => {
    const r = validateHealthInputs(data, NOW);
    return { success: r.success, data: r.data, issues: r.errors?.issues, fields: r.errors && getValidationErrors(r.errors) };
  }) },
  // Each input's bounds as read from its schema's checks (the form's limits and the plan's grading read them).
  fieldBounds: call([[Object.keys(healthInputSchema.shape)]], (fields: unknown) =>
    (Array.isArray(fields) ? fields.map((f) => [f, fieldBounds(String(f)) ?? null]) : null)),
  inputRangeFault: { schema: healthInputSchema, ...call([inputs], (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).map(([k, v]) => [k, inputRangeFault(k, v)]))) },
  measurementValueFault: call([Object.fromEntries(METRIC_TYPES.map((m) => [m, 50]))], (o: Record<string, number>) =>
    Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).map(([k, v]) => [k, measurementValueFault(k, v)]))),
  updateProfile: call([{ sex: 'female', birthYear: 1971, birthMonth: 3, heightCm: 175 }], (request: Parameters<typeof updateProfile>[1]) =>
    updateProfile(createEmptyFile({ deviceId: 'd1', now: NOW }), request, NOW)),
  buildChatContextJson: { schema: healthInputSchema, ...call([inputs], (payload: unknown) => buildChatContextJson(payload)) },
  parseUnifiedResult: call([MODEL_READ, { classification: 'other', reportDate: null }], (raw: unknown) => parseUnifiedResult(raw)),
  recordResults: call([fhir('Observation', OBSERVATION), fhir('DiagnosticReport', REPORT)], (r: { obs: unknown } & Record<string, unknown>) => {
    const { obs, ...record } = r && typeof r === 'object' ? r : ({} as { obs: unknown });
    return recordResults({ ...record, json: JSON.stringify(obs) ?? 'null' } as Parameters<typeof recordResults>[0]);
  }),
  parseProposedEdit: call([
    ['propose_field_edit', { field: EDITABLE_FIELDS[0], value: 80, unit: 'kg', date: '2026-01-15' }],
    ['propose_medication_edit', { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }],
    ['propose_profile_edit', { sex: 'male', height: { value: 175, unit: 'cm' } }],
  ], parseProposedEdit),
  medicationAnswerMisfit: call([['propose_medication_edit', { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }]], medicationAnswerMisfit),
  readProposedEdits: call([[[
    { kind: 'field', field: EDITABLE_FIELDS[0], displayValue: 80, unitSystem: 'si', date: '2026-01-15' },
    { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' },
    { kind: 'profile', sex: 'male', heightCm: 175 },
  ]]], (raw: unknown) => readProposedEdits(raw)),
  uploadFailure: call([[429, { code: 'busy' }], [422, { errorCode: 'too_long' }], [500, {}]], uploadFailure),
  labAnswer: call([[200, { success: true, data: EXTRACTION }], [429, { code: 'daily_limit' }]], labAnswer),
  labStreamAnswer: call([{ status: 200, body: { success: true, data: EXTRACTION } }, { status: 422, body: { errorCode: 'refused' } }],
    (line: unknown) => labStreamAnswer(line === undefined ? null : JSON.stringify(line))),
  classifyIdentityRead: call([['google-drive', 200, { user: { permissionId: 'p1' } }], ['dropbox', 200, { account_id: 'a1' }], ['github', 200, { id: 5 }]],
    (provider: IdentityProvider, status: number, body: unknown) => classifyIdentityRead(provider, status, body)),
  classifyTokenReply: call([{ account_id: 'a1' }], (reply: unknown) => classifyTokenReply(reply)),
  classifyCopies: call([[200, { files: [{ ownedByMe: true }], nextPageToken: 't', incompleteSearch: false }]], classifyCopies),
  runRoadmap: call([[{}, { values: [{ field: 'weightKg', value: 80, unit: 'kg', date: '2026-06-01' }], sex: 'male', height: { value: 175, unit: 'cm' } }]],
    (guest: unknown, raw: unknown) => runRoadmap(guest, raw, new Date(NOW))),
};

describe('the golden write switch', () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it('refuses to rewrite the golden under CI, and writes nothing', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'zod-golden-')), 'golden.json');
    vi.stubEnv('ZOD_GOLDEN_WRITE', '1');
    vi.stubEnv('CI', 'true');
    await expect(checkGolden(file, { platform: schemaTarget(platform) })).rejects.toThrow('never under CI');
    expect(existsSync(file)).toBe(false);
  });
});

describe('zod build change: the parse boundary behaves as before (golden from the classic build)', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('every target accepts, refuses and returns exactly what the golden holds', async () => {
    // buildChatContextJson computes age at the system date.
    vi.useFakeTimers({ now: new Date('2026-12-15T12:00:00Z'), toFake: ['Date'] });
    await checkGolden(new URL('./__fixtures__/zod-golden.json', import.meta.url).pathname, targets);
  }, 120_000);
});
