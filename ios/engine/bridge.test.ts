// US-25 AC18: the engine side of the native bridge matches its checked-in
// contract (bridge-contract.json). The contract's hash is the bridge id a
// downloaded engine must match, so drift here would let an engine reach an app
// that cannot serve it. The Swift side: EngineBridgeContractTests.swift.
import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contractSchema } from './contract-swift';
import { DOORS, EDIT_OUTCOME, type Door } from './contract';
import * as entry from './entry';
import { read, sample, now } from '../../packages/health-core/src/medication-provider.fixtures';
import { engine } from './bundle';
import { answered } from './bundle.test-helpers';
import { UPLOAD_REFUSAL_REASONS } from './upload-doors';

const contract = JSON.parse(readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8')) as {
  natives: Record<string, string>;
  events: string[];
  values: Record<string, string>;
  doors: Record<string, { args: string[]; returns?: string }>;
};
// Both-way additions that keep the bridge id (D14): never hashed.
const optional = JSON.parse(readFileSync(join(__dirname, 'bridge-optional.json'), 'utf8')) as {
  doors: Record<string, { optionalArgs?: string[]; optionalReturns?: string }>;
  optionalDoors: Record<string, { args: string[]; optionalArgs?: string[]; returns: string }>;
  optionalFields: Record<string, ({ name: string } & Record<string, unknown>)[]>;
  optionalValues: Record<string, string>;
};
const optionalArgs = (name: string) => (optional.optionalDoors[name] ?? optional.doors[name])?.optionalArgs ?? [];
const arity = (name: string) => (optional.optionalDoors[name] ?? contract.doors[name]).args.length + optionalArgs(name).length;

/** A door's parameter names, in order, read from its signature in entry.ts or library.ts (the library's doors, which
 *  entry.ts re-exports). */
function parameters(name: string): string[] {
  const source = ['entry.ts', 'cloud.ts', 'library.ts', 'inbox.ts', 'value-doors.ts', 'typed-doors.ts', 'medication-doors.ts', 'cloud-step.ts'].map((file) => readCode(join(__dirname, file))).join('\n');
  const signature = source.match(new RegExp(`export (?:async )?function ${name}\\(([^)]*)\\)`))?.[1];
  if (signature === undefined) throw new Error(`no signature for ${name} in entry.ts, cloud.ts, library.ts, inbox.ts, value-doors.ts, typed-doors.ts, medication-doors.ts or cloud-step.ts`);
  return [...signature.matchAll(/(?:^|,)\s*(\w+)\??\s*:/g)].map((m) => m[1]);
}

/** Contract arguments to call each optional door with (one entry per door in bridge-optional.json). */
const NOW = '2026-10-21T08:00:00.000Z';
/** A saving phone upload holding one read lab report with one value (the save door's freeze). */
const UPLOAD_SAVING = JSON.stringify({ phase: 'saving', platform: 'phone', run: 1, started: NOW, firstRead: NOW, attempt: 1,
  files: [{ id: 'f1', name: 'a.pdf', bytes: 1, hash: 'h-a', pages: { count: 1, truncated: false }, status: { s: 'read', choices: { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} },
    extraction: { classification: 'lab_report', reportDate: '2026-10-01', values: [{ metric: 'ldl', valueSI: 3.1, displayValue: 3.1, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' }], additionalValues: [], unrecognized: [], document: null } } }] });
/** An open phone upload holding one file being hashed (shared upload PR 12). */
const UPLOAD_OPEN = JSON.stringify({ phase: 'open', platform: 'phone', run: 1, started: NOW, firstRead: null,
  files: [{ id: 'f1', name: 'a.pdf', bytes: 1, hash: null, pages: null, status: { s: 'hashing' } }] });
const SAMPLE = readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8');
const SAMPLE_ARGS: Record<string, unknown[]> = {
  screenJson: [SAMPLE, NOW, 'phone', '{}'],
  chatEditsJson: [SAMPLE,
    JSON.stringify([{ kind: 'field', field: 'ldlC', displayValue: 3.4, unitSystem: 'si', date: '2026-10-01' }]), NOW, 'phone', '2026-10-21', '{}'],
  historyJson: [SAMPLE, 'ldl', NOW, 'phone', '{}'],
  remindersJson: [SAMPLE, NOW, 'phone'],
};
// A promise door needs its own fakes, so its older call is tested in the file named here.
const PROMISE_DOORS_TESTED: Record<string, string> = { cloudOpen: 'cloud-same-record.test.ts' };
/** A door's answer with its timing fields (`ms`) left out, which differ call to call. */
const untimed = (text: string) => JSON.stringify(JSON.parse(text, (key, value) => (key === 'ms' ? undefined : value)));

/** The member names of an exported interface, read from the source. */
function members(file: string, name: string): string[] {
  const source = readCode(join(__dirname, file));
  const body = source.slice(source.indexOf(`export interface ${name} {`));
  const block = body.slice(0, body.indexOf('\n}\n'));
  return [...block.matchAll(/^ {2}(\w+)\(/gm)].map((m) => m[1]);
}

describe('bridge contract (US-25 AC18)', () => {
  it('every door the engine exports is in the contract or is an optional door, never both, with its arity', () => {
    const doors = Object.entries(engine).filter(([, v]) => typeof v === 'function');
    const listed = [...Object.keys(contract.doors), ...Object.keys(optional.optionalDoors)];
    expect(doors.map(([k]) => k).sort()).toEqual(listed.sort());
    expect(new Set(listed).size, 'a door in both').toBe(listed.length);
    for (const [name, fn] of doors) expect((fn as (...a: unknown[]) => unknown).length, name).toBe(arity(name));
  });

  // 2026-11-05 (orchestrator): an optional door keeps the bridge id. An old app never calls it; a
  // new app reaches it only through optionalCall, whose nil for a missing door is the safety.
  it('an optional door names its arguments in entry.ts, says what it answers, and is nowhere in the contract', () => {
    for (const [name, door] of Object.entries(optional.optionalDoors)) {
      expect(parameters(name), name).toEqual([...door.args, ...optionalArgs(name)]);
      expect(door.returns, name).toBeTruthy();
      expect(readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8'), name).not.toContain(name);
    }
  });

  // Append-only: a shipped app decodes each optional door's answer. A door or a field may be added
  // here; none is ever renamed, retyped or dropped, and a door's arguments never change. An optional door goes only with a bridge
  // move, which no earlier build crosses: labReviewGroupsJson did (US-52 AC20, ios/architecture.md D3).
  // `bytes`: a door answering a Promise of an ArrayBuffer, not JSON. With no cloud open here it
  // answers the cloud failure not-open; its bytes answer is pinned in cloud.test.ts (US-73 AC12).
  // `words`: a door answering a Promise of one bare word, never JSON (S50b).
  // `envelope`: the answer comes in {ok: true, value} (I-10), the frozen shape the value's. Five moved
  // with US-25 AC49's bridge move; the shared upload's five sync doors with AC50, the id kept: an
  // optional door's flag is not hashed, and no build is cut on 240ba281cc07e5e8 before the last
  // envelope step (ios/architecture.md D3's hard condition), so no build reads the old shape.
  // The Save, a Promise door, with AC51's bridge move; documentOriginal and cloudEraseHeld with AC52's.
  const provider = JSON.stringify(read(sample()));
  const snapshot = JSON.parse(entry.medicationReviewJson(provider, 'phone', false, now, 'phone'));
  const FROZEN_OPTIONAL_DOORS: Record<string, { args: string[]; call: unknown[]; shape?: unknown; bytes?: true; notOpen?: true; words?: string[]; envelope?: true }> = {
    phoneEdit: {
      args: ['recordJson', 'editJson', 'shownEpoch', 'shownUnits', 'shownLpaUnit', 'nowIso', 'deviceId', 'unitsJson'],
      call: [SAMPLE, '{"kind":"units","unitSystem":"si"}', 0, 'si', 'nmol/L', NOW, 'phone', '{}'], shape: { ok: 'boolean', record: 'string' }, envelope: true,
    },
    moveTestJson: {
      args: ['request'], envelope: true,
      call: [JSON.stringify({ kind: 'eligible', record: SAMPLE, now: NOW, deviceId: 'phone', units: 'si',
        lpaUnit: 'nmol/L', choicesJson: '{}' })],
      shape: { kind: 'string', rowIds: ['string'], title: 'string' },
    },
    removeValueJson: {
      args: ['request'], envelope: true,
      call: [JSON.stringify({ kind: 'offer', record: SAMPLE, now: NOW, deviceId: 'phone', choicesJson: '{}', metric: 'ldl',
        dates: Object.fromEntries((JSON.parse(SAMPLE).labValues as { recordedAt: string }[]).map(row => [row.recordedAt.slice(0, 10), 'a day'])) })],
      shape: { kind: 'string', values: [{ rowId: 'string', ids: ['string'], body: 'string' }], action: 'string', title: 'string',
        remove: 'string', keep: 'string', changed: 'string' },
    },
    // US-83 AC5
    typedEntryJson: { args: ['ask'], envelope: true, call: [JSON.stringify({ kind: 'add', text: '72', metric: 'weight', editing: false, day: '2026-10-20', epoch: 0, units: 'si', lpaUnit: 'nmol/L', choices: {} })], shape: { canSave: 'boolean', message: 'string?', editJson: 'string?' } },
    onboardingAnswerJson: { args: ['ask'], envelope: true, call: [JSON.stringify({ step: 'sex', sex: 'male', saved: null })], shape: { canContinue: 'boolean', message: 'string?', editJson: 'string?' } },
    otherUnitJson: { args: ['metric', 'typed', 'unit'], call: ['ldl', '130', 'si'], shape: { unit: 'string', question: 'string', action: 'string' }, envelope: true },
    // With no cloud open every other request answers not-open; its answers are pinned in apple-health-days.test.ts.
    appleHealthDaysJson: { args: ['request'], call: [JSON.stringify({ kind: 'status', erase: '[0,null]' })], notOpen: true, envelope: true },
    inboxStart: { args: ['port'], call: [() => '{"text":null}'], words: [''], envelope: true }, // US-82 AC13; the port and the answers with a cloud open: inbox.test.ts
    inboxRunJson: { args: ['request'], call: ['{"kind":"auto"}'], shape: { busy: 'boolean' }, envelope: true },
    cloudStepJson: { // US-83 AC6: every answer, against both case tables, in cloud-step.test.ts
      args: ['ask'], call: [JSON.stringify({ ask: 'connection', event: { type: 'signInReturned', key: 0, provider: 'dropbox', otherAccount: false } })], envelope: true,
      shape: { answer: 'string', state: 'string', provider: 'string', attempt: 'number', firstConnect: 'boolean', signInKey: 'number', effects: [{ type: 'string' }] },
    },
    phoneWordsJson: { args: [], call: [], shape: { common: { save: 'string' }, tour: { spoken: 'string' } }, envelope: true },
    placeName: { args: ['name'], call: ['iPhone'], words: [''], envelope: true },
    labSearchJson: { args: ['text'], call: ['ferr'], shape: [{ name: 'string', key: 'string', kind: 'string', units: ['string'] }], envelope: true },
    bpSysAdvance: { args: ['systolic', 'diastolic'], call: ['120', ''], words: ['advance', 'defer', 'stay'], envelope: true }, // US-02 AC12
    phoneHoldsJson: { args: ['phoneJson', 'shownJson', 'nowIso', 'deviceId'], call: [provider, provider, now, 'phone'], shape: 'boolean', envelope: true }, // US-25 AC92
    phoneUnitSystem: { args: ['locale', 'timeZone', 'measurement', 'regionMeasurement'], call: ['en-US', 'America/New_York', 'ussystem', 'ussystem'], words: ['conventional', 'si'], envelope: true }, // US-05 AC8
    medicationRecordsRulesJson: { args: [], call: [], shape: { version: 'number' }, envelope: true },
    medicationImportJson: {
      args: ['recordsJson', 'recordJson', 'recordId', 'erase', 'nowIso', 'deviceId'],
      call: ['[]', provider, 'phone', '', now, 'phone'], envelope: true,
      shape: { ok: 'boolean', record: 'string', outcome: { medicines: 'number', added: 'number', alreadyInRecord: 'number', withdrawn: 'number', notRead: 'number' } },
    },
    medicationListJson: {
      args: ['recordJson', 'nowIso', 'deviceId'], call: [provider, now, 'phone'], envelope: true,
      shape: { current: [[{ displayName: 'string', directions: 'string', providerStatus: 'string', date: 'string' }]], past: 'object' },
    },
    medicationReviewJson: {
      args: ['recordJson', 'recordId', 'incomplete', 'nowIso', 'deviceId'], call: [provider, 'phone', false, now, 'phone'], envelope: true,
      shape: { recordId: 'string', epoch: 'number', offers: [{ key: 'string', kind: 'string', versions: ['string'] }] },
    },
    medicationReviewSaveJson: {
      args: ['draftJson', 'incomplete', 'recordJson', 'recordId', 'erase', 'nowIso', 'deviceId'],
      call: [JSON.stringify({ ...snapshot, choices: [{ kind: 'dismiss' }] }), false, provider, 'phone', '', now, 'phone'], envelope: true,
      shape: { ok: 'boolean', record: 'string', outcome: { confirmed: 'number' } },
    },
    labResultsRulesJson: { args: [], call: [], shape: { version: 'number' }, envelope: true }, // lead M1, US-72
    libraryReadingJson: { // US-77 AC34
      args: ['id'], call: ['weight-waist'], envelope: true,
      shape: { sections: [{ heading: 'string', pieces: [{ kind: 'string' }] }] },
    },
    libraryFigureJson: { // US-77 AC37
      args: ['id'], call: ['waistHeight'], envelope: true,
      shape: { scene: { version: 'number', layers: [{ name: 'string' }] }, palette: 'object', contrastWeight: 'number', minimumStroke: 'number', miterLimit: 'number', figureLabel: 'string', replayLabel: 'string' },
    },
    guideLinkFor: { args: ['place', 'key'], call: ['value', 'blood_pressure'], envelope: true, shape: { id: 'string', title: 'string', label: 'string' } }, // US-77 AC44
    onboardingPlanJson: { // US-54 AC14
      args: ['ask'], envelope: true,
      call: [JSON.stringify({ profile: { sex: true, birth: false, height: false }, hasWeight: false, weightDay: null, today: '2026-10-26', healthAsked: false, onlyMissing: false, fromHealth: ['sex'] })],
      shape: { supplied: ['string'], first: 'string', steps: [{ step: 'string', next: 'string?', previous: 'string?' }] },
    },
    supplementDoseSaveJson: { args: ['ask'], call: [JSON.stringify({ text: '5', stored: null, shown: '' })], shape: { dose: 'number?' }, envelope: true }, // US-06 AC35
    medicineSheetSaveJson: { // US-79 AC29a
      args: ['ask'], envelope: true, call: [JSON.stringify({ row: { key: 'ezetimibe', topic: 'cholesterol', label: 'Ezetimibe', status: 'taking', drug: 'ezetimibe', dose: 10, choices: [{ value: 'ezetimibe', label: 'Ezetimibe', doses: [10] }], typedDose: false }, held: { status: 'notTaking' } })],
      shape: { kind: 'string', answer: { key: 'string', status: 'string', drug: 'string?', dose: 'number?' } },
    },
    bloodTestSearchJson: { args: ['ask'], call: [JSON.stringify({ search: 'vitamin d', held: [{ id: 'ldl', key: 'ldl', core: true, label: 'LDL cholesterol', unit: 'mmol/L' }], offersPsa: false })], shape: { tests: [{ row: 'string?', name: 'string', units: ['string'] }], add: 'string?' }, envelope: true }, // US-83 AC5
    supplementSearchJson: { args: ['ask'], call: [JSON.stringify({ search: 'm', choices: [{ key: 'magnesium', name: 'Magnesium' }], taken: [] })], shape: { state: 'string', options: [{ kind: 'string', key: 'string?', name: 'string' }] }, envelope: true }, // US-06 AC36
    documentOriginal: { args: ['id'], call: ['doc-1'], bytes: true, envelope: true },
    cloudOnline: { args: [], call: [], shape: {}, envelope: true }, // US-09 AC30: '{}', nothing to read
    cloudEraseHeld: { args: [], call: [], words: ['none', 'transient', 'definite', 'unknown', 'expired'], envelope: true }, // S50b: 'none' with no cloud open
    uploadVerdictsJson: {
      args: ['request'],
      call: [JSON.stringify({ files: [{ name: 'a.pdf', bytes: 1 }], zipMembers: ['a.pdf'] })],
      shape: { limits: { fileBytes: 'number', zipBytes: 'number', zipMembers: 'number', folderBytes: 'number', pdfPages: 'number', textPageChars: 'number', photoPx: 'number', filesPerPick: 'number' }, files: ['string'], zipMembers: ['string'], fileTypes: { pdf: 'string', heic: 'string' } },
      envelope: true,
    },
    // Shared upload PR 12 (US-52 AC8c): one phone pick of one file, on an empty record.
    uploadStartJson: { args: ['platform'], call: ['phone'], shape: { phase: 'string', platform: 'string', run: 'number' }, envelope: true },
    uploadStepJson: {
      args: ['stateJson', 'eventJson', 'recordJson', 'deviceId'],
      call: [JSON.stringify({ phase: 'choosing', platform: 'phone', run: 0 }), JSON.stringify({ type: 'picked', files: [{ id: 'f1', name: 'a.pdf', bytes: 1, kind: 'file' }], needsConsent: false, now: NOW }), '', 'phone'],
      shape: { state: { phase: 'string', run: 'number', files: [{ id: 'string', name: 'string', status: { s: 'string' } }] }, effects: [{ type: 'string', run: 'number' }] },
      envelope: true,
    },
    uploadViewJson: {
      args: ['stateJson', 'recordJson', 'nowIso', 'cloudConnected', 'deviceId'],
      call: [UPLOAD_OPEN, '', NOW, true, 'phone'],
      shape: { summary: 'string', files: { row: 'string', rows: [{ fileId: 'string', name: 'string', status: 'string' }] }, save: { label: 'string', enabled: 'boolean' } },
      envelope: true,
    },
    uploadSavePlanJson: {
      args: ['stateJson', 'recordJson', 'nowIso', 'cloudConnected', 'deviceId'],
      call: [UPLOAD_OPEN, '', NOW, true, 'phone'],
      shape: { counts: { values: 'number', documents: 'number', archived: 'number', originals: 'number' } },
      envelope: true,
    },
    uploadUsageJson: { args: ['stateJson'], call: [UPLOAD_OPEN], shape: { known: 'number', failedFinal: 'number' }, envelope: true },
    // The one Save (US-52 AC8c): a saving pick of one read lab report, off-cloud, onto an empty record.
    uploadSaveJson: {
      args: ['stateJson', 'recordJson', 'erase', 'nowIso', 'deviceId', 'originalsJson', 'readOriginal'],
      call: [UPLOAD_SAVING, '', '', NOW, 'phone', '{}', () => null],
      shape: { ok: 'boolean', record: 'string', outcome: { values: 'number', documents: 'number', archived: 'number', unstored: 'number' } },
      envelope: true, // US-25 AC51: the Promise resolves the envelope
    },
  };
  /** Where `answer` drops or retypes what `frozen` holds: [] when it holds at least the frozen shape. */
  function shapeFaults(frozen: unknown, answer: unknown, at = '$'): string[] {
    // 'string?': a field that is the type or null (an UploadView line that may be absent).
    if (typeof frozen === 'string' && frozen.endsWith('?')) return answer === null ? [] : shapeFaults(frozen.slice(0, -1), answer, at);
    if (typeof frozen === 'string') return typeof answer === frozen ? [] : [`${at}: ${typeof answer}, not ${frozen}`];
    if (Array.isArray(frozen)) {
      if (!Array.isArray(answer) || !answer.length) return [`${at}: no array to check`];
      return answer.flatMap((item, i) => shapeFaults(frozen[0], item, `${at}[${i}]`));
    }
    if (typeof answer !== 'object' || answer === null) return [`${at}: not an object`];
    return Object.entries(frozen as Record<string, unknown>).flatMap(([key, inner]) =>
      key in answer ? shapeFaults(inner, (answer as Record<string, unknown>)[key], `${at}.${key}`) : [`${at}.${key}: missing`]);
  }

  // US-13 AC31, AC33: an app built before the FIT row sends no `fits`, and one before a letter's row no `letters`.
  const FITS_DOORS = ['uploadStepJson', 'uploadViewJson', 'uploadSavePlanJson', 'uploadSaveJson'];
  it('every optional door is frozen, its arguments as they shipped and its answer holding the frozen shape', async () => {
    expect(Object.keys(optional.optionalDoors).sort()).toEqual(Object.keys(FROZEN_OPTIONAL_DOORS).sort());
    for (const [name, frozen] of Object.entries(FROZEN_OPTIONAL_DOORS)) {
      expect(optional.optionalDoors[name].args, name).toEqual(frozen.args);
      expect(optionalArgs(name), name).toEqual(FITS_DOORS.includes(name) ? ['fits', 'letters'] : []);
      expect((DOORS as Record<string, Door>)[name].envelope, name).toBe(frozen.envelope);
      const door = engine[name] as (...a: unknown[]) => unknown;
      const answer = async () => {
        const answered = await door(...frozen.call);
        return frozen.envelope ? (answered as { value: unknown }).value : answered;
      };
      if (frozen.bytes || frozen.notOpen) expect(await door(...frozen.call), name).toMatchObject({ ok: false, kind: 'cloud', reason: 'not-open' });
      else if (frozen.words) expect(frozen.words, name).toContain(await answer());
      else expect(shapeFaults(frozen.shape, JSON.parse(await answer() as string)), name).toEqual([]);
    }
  });

  // Review R3 of PR 1844: the shared upload doors' COMPLETE answers, every field Swift decodes, frozen
  // (append-only like the rest): the view in each of its states, the save plan, every effect, the
  // usage counts, and the refusal with its reasons: as the app calls them, through the envelope (US-25 AC50).
  it('shared upload doors: every field of the view, plan, effects, usage and refusal is frozen', () => {
    const v = (metric: string, x: number, confidence = 'high', more = {}) => ({ metric, valueSI: x, displayValue: x, displayUnit: 'mmol/L', displaySystem: 'si', confidence, ...more });
    const lab = (reportDate: string | null, values: unknown[], more = {}) => ({ classification: 'lab_report', reportDate, values, additionalValues: [], unrecognized: [], document: null, ...more });
    const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: { classification: 'clinic_letter', title: 'Letter', documentDate: '2026-01-01', contentMarkdown: 'x', metadata: {} } };
    const NO = { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} };
    const f = (id: string, status: unknown, more = {}) => ({ id, name: `${id}.pdf`, bytes: 1, hash: `h-${id}`, pages: { count: 1, truncated: false }, status, ...more });
    const files = [
      f('lab', { s: 'read', extraction: lab('2026-10-01', [v('ldl', 3.1), v('hdl', 1.2, 'low')], { additionalValues: [{ name: 'Ferritin', value: 80, unit: 'µg/L' }], refusedValues: [{ metric: 'creatinine', value: 90, unit: '', reason: 'No unit printed.' }] }), choices: NO }),
      f('undated', { s: 'read', extraction: lab(null, [v('ldl', 3.2)]), choices: NO }),
      f('prev', { s: 'read', extraction: lab('2026-10-02', [v('ldl', 3.3, 'high', { recordedAt: 'undated', printedMonth: '2025-05' })]), choices: NO }),
      f('letter', { s: 'read', extraction: letter, choices: NO }, { pages: { count: 1, truncated: true } }),
      f('bad', { s: 'failed', reason: 'network', attempt: 1 }),
      f('go', { s: 'sending', attempt: 1 }, { zip: 'z.zip' }),
      f('kn', { s: 'known', as: 'document', archiveOnly: true }, { hash: 'h-meta' }),
    ];
    const open = { phase: 'open', platform: 'phone', run: 1, started: NOW, firstRead: NOW, files };
    const record = JSON.stringify({ ...JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8')),
      documents: [{ id: 'd2', title: 'Held', type: 'clinic_letter', date: '2026-01-01', fileRef: '', contentHash: 'h-meta', mimeType: '', extractedText: '', addedAt: NOW, metadata: {}, sourceFileName: 'kn.pdf' }] });
    const call = answered;
    const row = { fileId: 'string', ref: 'string', label: 'string', reasons: 'object', conflict: 'string?', ticked: 'boolean', replaces: 'string?', replacing: 'boolean', error: 'string?',
      value: 'string', unit: 'string', question: 'string?', unitNote: 'string?', day: 'string?', dayLine: 'string?', replace: 'string?', replaceLabel: 'string?', held: 'string?' };
    const SECTIONS: Record<string, unknown> = {
      undated: { kind: 'string', fileId: 'string', title: 'string', label: 'string', name: 'string', choose: 'string', chosen: 'string?' },
      undatedPrevious: { kind: 'string', fileId: 'string', name: 'string', month: 'string?', before: 'string?' },
      unsure: { kind: 'string', title: 'string', footer: 'string', rows: [row] },
      failed: { kind: 'string', title: 'string', rows: [{ fileId: 'string', name: 'string', line: 'string' }], retry: 'string?' },
      notSaved: { kind: 'string', title: 'string', lines: ['string'], footer: 'string' },
    };
    const view = call('uploadViewJson', JSON.stringify(open), record, NOW, true, 'phone');
    expect(shapeFaults({
      progress: { done: 'number', total: 'number', line: 'string', zip: 'string' }, summary: 'string',
      sure: { line: 'string', showAll: 'string', rows: [row], hide: 'string' },
      documents: {
        line: 'string', rows: [{ fileId: 'string', title: 'string', kind: 'string', date: 'string', dateKnown: 'boolean', kindKey: 'string', day: 'string?' }],
        kinds: [{ key: 'string', word: 'string' }], setDate: 'string', removeDate: 'string',
      },
      files: { row: 'string', rows: [{ fileId: 'string', name: 'string', status: 'string' }] },
      notices: [{ fileId: 'string', name: 'string', line: 'string' }],
      save: { label: 'string', enabled: 'boolean', why: 'string?', error: 'string?' }, stop: { label: 'string' },
      phase: 'string', refused: 'string?', closeEnabled: 'boolean', doneLabel: 'string', engineError: 'string', editable: 'boolean',
    }, view)).toEqual([]);
    expect(view.sections.map((x: { kind: string }) => x.kind).sort()).toEqual(Object.keys(SECTIONS).sort());
    for (const section of view.sections) expect(shapeFaults(SECTIONS[section.kind], section), section.kind).toEqual([]);
    const failed = call('uploadViewJson', JSON.stringify({ ...open, phase: 'saveFailed', attempt: 1, message: 'Could not save.' }), record, NOW, true, 'phone');
    expect(shapeFaults({ save: { label: 'string', enabled: 'boolean', error: 'string' } }, failed)).toEqual([]);
    const done = call('uploadViewJson', JSON.stringify({ ...open, phase: 'done', outcome: { values: 1, documents: 1, archived: 1, unstored: 1 } }), record, NOW, true, 'phone');
    expect(shapeFaults({ done: { line: 'string', archived: 'string', unstored: 'string' } }, done)).toEqual([]);

    const fields = { documentType: 'string', title: 'string', documentDate: 'string?', contentMd: 'string', metadata: 'object', sourceFileName: 'string' };
    const plan = call('uploadSavePlanJson', JSON.stringify({ ...open, files: files.filter((x) => x.id !== 'go') }), record, NOW, true, 'phone');
    expect(shapeFaults({
      labRows: [{ fileId: 'string', rows: [{ kind: 'string', value: 'number', recordedAt: 'string', source: 'string' }] }],
      documents: [{ fileId: 'string', fields }], labArchives: [{ fileId: 'string', sourceFileName: 'string', reportDate: 'string?' }],
      archiveOnly: [{ fileId: 'string', fields }], counts: { values: 'number', documents: 'number', archived: 'number', originals: 'number' },
    }, plan)).toEqual([]);

    // Every effect, from the steps that make them.
    const step = (state: unknown, event: unknown) => call('uploadStepJson', JSON.stringify(state), JSON.stringify(event), '', 'phone');
    const picked = step({ phase: 'choosing', platform: 'phone', run: 0 }, { type: 'picked', needsConsent: false, now: NOW,
      files: [{ id: 'z', name: 'z.zip', bytes: 1, kind: 'zip' }, { id: 'a', name: 'a.pdf', bytes: 1, kind: 'file' }, { id: 'x', name: 'x.exe', bytes: 1, kind: 'file' }] });
    const hashed = step(picked.state, { type: 'hashed', run: 1, id: 'a', hash: 'h-a' });
    const converted = step(hashed.state, { type: 'converted', run: 1, id: 'a', pages: 1, truncated: false });
    const stopped = step(converted.state, { type: 'stop' });
    const saving = step({ ...open, files: files.filter((x) => x.id !== 'go') }, { type: 'saveStarted' });
    const effects = [picked, hashed, converted, stopped, saving].flatMap((x) => x.effects);
    const EFFECTS: Record<string, unknown> = {
      list: { type: 'string', run: 'number', id: 'string' }, hash: { type: 'string', run: 'number', id: 'string' }, convert: { type: 'string', run: 'number', id: 'string' },
      send: { type: 'string', run: 'number', id: 'string', attempt: 'number', flags: { ownDates: 'boolean', undatedPrev: 'boolean', refusedRows: 'boolean' } },
      abort: { type: 'string', run: 'number', ids: ['string'] }, forget: { type: 'string', run: 'number', ids: ['string'] }, save: { type: 'string', run: 'number', attempt: 'number' },
    };
    expect([...new Set(effects.map((x: { type: string }) => x.type))].sort()).toEqual(Object.keys(EFFECTS).sort());
    // US-25 AC76. The generated reader keeps each field the runner uses.
    // It ignores run on abort and forget, even if absent.
    const stepAnswer = DOORS.uploadStepJson.result.parse({ effects });
    expect(stepAnswer.effects).toEqual(effects.map((effect: { type: string; ids?: string[] }) =>
      ['abort', 'forget'].includes(effect.type) ? { type: effect.type, ids: effect.ids } : effect));
    expect(contractSchema().types.UploadEffect).toMatchObject({ type: 'union', discriminator: 'type', open: true });
    for (const effect of effects) expect(shapeFaults(EFFECTS[effect.type], effect), effect.type).toEqual([]);

    expect(shapeFaults({ known: 'number', failedFinal: 'number', firstReadSeconds: 'number' }, call('uploadUsageJson', JSON.stringify(open)))).toEqual([]);
    const refusal = call('uploadStepJson', '{', '{}', '', 'phone');
    expect(shapeFaults({ kind: 'string', ok: 'boolean', reason: 'string', message: 'string' }, refusal)).toEqual([]);
    expect(refusal).toMatchObject({ kind: 'refused', ok: false, reason: 'invalid-state' });
    expect(UPLOAD_REFUSAL_REASONS).toEqual(['invalid-platform', 'invalid-state', 'invalid-event', 'invalid-record', 'record-too-new', 'engine-error']);
  });

  // US-25 AC49 (I-10): a typed answer's optional fields stay out of the hash, so each is frozen here
  // instead, by type, union case, name and its whole wire (an array's element, an inline list's
  // values): append-only, a field added here and in contract.ts, never renamed, retyped, moved or dropped.
  const FROZEN_OPTIONAL_FIELDS: Record<string, string[]> = {
    EditOutcome: [
      '{"name":"record","type":"string","optional":true}',
      '{"name":"erase","type":"string","optional":true}',
      '{"name":"healthRecords","type":"ref","ref":"HealthRecordCounts","optional":true}',
    ],
    EngineFailure: ['{"case":"refused","name":"existingId","type":"string","optional":true}', '{"case":"cloud","name":"switchMessage","type":"string","optional":true}'],
    HealthRecordCounts: ['{"name":"undated","type":"int","optional":true}', '{"name":"held","type":"bool","optional":true}',
      '{"name":"lines","type":"array","items":{"type":"string"},"optional":true}'],
  };
  it('every optional field of a typed answer is in bridge-optional.json and frozen, as it shipped', () => {
    const listed = Object.fromEntries(Object.entries(optional.optionalFields).map(([type, fields]) => [type, fields.map((f) => JSON.stringify(f))]));
    expect(listed).toEqual(FROZEN_OPTIONAL_FIELDS);
  });

  it('the frozen-shape check catches a dropped or retyped field', () => {
    const shape = [{ name: 'string', units: ['string'] }];
    expect(shapeFaults(shape, [{ name: 'Ferritin', units: ['µg/L'], extra: 1 }])).toEqual([]);
    expect(shapeFaults(shape, [{ units: ['µg/L'] }])).toEqual(['$[0].name: missing']);
    expect(shapeFaults(shape, [{ name: 'Ferritin', units: [1] }])).toEqual(['$[0].units[0]: number, not string']);
  });

  // US-61 / D14: an optional trailing argument or return field keeps the bridge id, so
  // over-the-air engines keep reaching the builds that serve it.
  it('optional additions name only contract doors, add only arguments and returns, and never repeat a contract arg', () => {
    expect(Object.keys(optional).sort()).toEqual(['about', 'doors', 'optionalDoors', 'optionalFields', 'optionalValues']);
    for (const [name, door] of Object.entries(optional.doors)) {
      expect(contract.doors[name], name).toBeDefined();
      expect(Object.keys(door).every((k) => k === 'optionalArgs' || k === 'optionalReturns'), name).toBe(true);
      expect((door.optionalArgs?.length ?? 0) > 0 || !!door.optionalReturns, `${name}: optionalArgs or optionalReturns`).toBe(true);
      for (const arg of optionalArgs(name)) expect(contract.doors[name].args, name).not.toContain(arg);
    }
  });

  // PR 399 re-check R1: the count alone let an optional argument move ahead of a contract one.
  it('each optional argument trails the contract ones, by name and in order, in entry.ts', () => {
    for (const name of Object.keys(optional.doors)) {
      if (optionalArgs(name).length === 0) continue; // a return-only addition: no optional argument to place
      expect(parameters(name), name).toEqual([...contract.doors[name].args, ...optionalArgs(name)]);
    }
  });

  // An older app sends only the contract arguments: the door must answer, and answer as if
  // each optional argument were passed as undefined.
  it('every optional door answers an older app\'s call as it answers undefined optional arguments', () => {
    for (const name of Object.keys(optional.doors)) {
      if (optionalArgs(name).length === 0) continue; // a return-only addition: no argument an older app could omit
      if (PROMISE_DOORS_TESTED[name]) continue;
      const args = SAMPLE_ARGS[name];
      expect(args, `${name}: add its contract arguments to SAMPLE_ARGS`).toBeDefined();
      expect(args.length, name).toBe(contract.doors[name].args.length);
      const door = (entry as unknown as Record<string, (...a: unknown[]) => string>)[name];
      const older = door(...args);
      const undefinedOptional = door(...args, ...optionalArgs(name).map(() => undefined));
      expect(untimed(older), name).toBe(untimed(undefinedOptional));
    }
  });

  // The id the app serves (EngineRelease.bridge). A real bridge change (anything an older
  // app cannot do without) moves the id and updates this literal; bridge-optional.json is
  // never a way around that, only for additions that work both ways (D3, D14). Moved
  // 2026-11-01 (Brad: still in beta, no downloads): US-07 AC8's labEgfrOutdated plus
  // US-61's optional isUS and usProducts; builds 3 and 4 no longer take OTA engines. Moved
  // 2026-11-02: US-12 AC20's limits in the chat context; build 5 no longer takes OTA engines.
  // Moved 2026-11-02 again: US-67's chatEditsJson door, a door an older app cannot serve.
  // Moved again 2026-11-02 for US-72 (D10): the healthRecords edit kind is named in the
  // contract, so an app that sends it never runs an older engine without the case.
  // Moved 2026-11-03: the two merged (US-67's door and the healthRecords edit).
  // Moved 2026-12-04: the first lab import's three doors left the contract (US-52 AC20).
  // Moved 2026-12-04 again (US-25 AC49, I-10 step 2): the reads and edits answer the failure
  // envelope, and each contract door's wire and its answers' types are hashed.
  // Moved 2026-12-05 (US-25 AC51, I-10 step 4): documentSave and the settle doors answer it.
  // Moved 2026-12-05 (US-25 AC52, I-10 step 5a): cloudOpen, cloudRefresh, cloudFlush and cloudClose answer it.
  // Moved 2026-12-07 (US-25 AC53, I-10 step 5b): cloudErase answers it, the last door to move.
  it('the contract hashes to exactly the bridge id the app serves (7f19eeb6cad4bb11; US-77 moved it)', () => {
    const bytes = readFileSync(join(__dirname, 'bridge-contract.json'));
    expect(createHash('sha256').update(bytes).digest('hex').slice(0, 16)).toBe('7f19eeb6cad4bb11');
    expect(contract.doors.screenJson.args).toEqual(['recordJson', 'nowIso', 'deviceId', 'unitsJson']);
    // US-80: the storefront code trails isUS, outside the hash.
    expect(optional.doors.screenJson.optionalArgs).toEqual(['isUS', 'market', 'includeLayout', 'hasSettings']);
  });

  // US-72 (D10): an engine without the healthRecords case would throw on it, so the
  // edit kind and its answer are in the contract, not an optional addition.
  it('names the healthRecords edit and its counts in applyEditJson and cloudEdit', () => {
    expect(contract.doors.applyEditJson.returns).toContain("healthRecords {kind:'healthRecords', records:[{sourceId, resourceType, fhirVersion, json}]}");
    expect(contract.doors.applyEditJson.returns).toContain('{added, corrected, withdrawn, alreadyInRecord, notRead}');
    expect(contract.doors.cloudEdit.returns).toContain('healthRecords');
  });

  // US-72 AC18: the door's answer counts a result with a bad date as undated, inside notRead.
  // The count is optional, so an answer from an engine before it still parses, and it stays out of
  // the hash (US-25 AC49: bridge-optional.json optionalFields, frozen below).
  it('a healthRecords answer counts a bad date as undated, and one without the count still parses', () => {
    const record = entry.newRecordJson(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    const ldl = (id: string, date: Record<string, unknown>) => ({ sourceId: 'src', resourceType: 'Observation', fhirVersion: '4.0.1', json: JSON.stringify({
      resourceType: 'Observation', id, status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '13457-7' }] },
      valueQuantity: { value: 3.1, unit: 'mmol/L' }, issued: '2026-10-02T09:00:00Z', ...date }) });
    const edit = { kind: 'healthRecords', records: [ldl('a', { effectiveDateTime: '2026-10-01' }), ldl('b', { effectivePeriod: { start: 20261001 } }), ldl('c', { effectiveDateTime: '2026-02-30' })] };
    const answer = EDIT_OUTCOME.parse(JSON.parse(entry.applyEditJson(record, JSON.stringify(edit), NOW, 'phone')));
    expect(answer.healthRecords).toEqual({ added: 1, corrected: 0, withdrawn: 0, alreadyInRecord: 0, notRead: 2, undated: 2, held: true, lines: ['LDL cholesterol · 1 Oct 2026'] });
    expect(EDIT_OUTCOME.parse({ ok: true, healthRecords: { added: 0, corrected: 0, withdrawn: 0, alreadyInRecord: 0, notRead: 1 } }).healthRecords?.undated).toBeUndefined();
  });

  it('every value the engine exports is in the contract', () => {
    const values = Object.entries(entry).filter(([, v]) => typeof v !== 'function').map(([k]) => k);
    expect(values.sort()).toEqual([...Object.keys(contract.values), ...Object.keys(optional.optionalValues)].sort());
    expect(entry.updateCheckMinutes).toBe(5);
  });

  it('the natives the engine calls are the contract natives', () => {
    const used = [...members('shim.ts', 'Natives'), ...members('cloud-adapters.ts', 'CloudNatives')];
    expect(used.sort()).toEqual(Object.keys(contract.natives).sort());
  });

  it('the events the engine sends are the contract events', () => {
    const source = ['cloud.ts', 'cloud-adapters.ts'].map((file) => readCode(join(__dirname, file))).join('\n');
    const sent = new Set([...source.matchAll(/__native\.notify\('(\w+)'/g)].map((m) => m[1]));
    expect([...sent].sort()).toEqual([...contract.events].sort());
  });

  // US-56 AC8 (adversary R1, Codex R1): from 60 the vo2Bands Low line (p20) can exceed p50
  // (men 80 to 89), which an app built before it cannot draw. Naming the row and that meaning
  // in the contract moves the bridge id, so such an app refuses an engine that serves it.
  it('names the vo2Bands row and its Low line that can exceed p50', () => {
    const returns = contract.doors.screenJson.returns ?? '';
    expect(returns).toContain('myData.vo2Bands is the VO2 max bands row {sex, fromAge, toAge, p20, p50, p80} or null');
    expect(returns).toContain('p20 is the Low line');
    expect(returns).toContain('can exceed p50');
  });
});

it('AC47 history carries the optional single-day line for blood pressure', () => {
  expect(JSON.parse(entry.historyJson(SAMPLE, 'blood_pressure', NOW, 'phone'))).toMatchObject({
    singleReadingLine: 'A trend shows once there is another reading.',
  });
});
