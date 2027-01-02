// Never log upload state. It holds file names, hashes and read values.
import { phonePlatform } from './place';
import { initialUpload, transition, uploadFileName, type UploadEvent, type UploadState } from '../../packages/health-core/src/upload-flow';
import { ATTEST_PART, maybeText, NETWORK_FAILURE, PHONE_CHANGE, platform, UPLOAD_EVENTS, UPLOAD_STATE, webDocumentFix } from '../../packages/health-core/src/upload-schema';
import { knownAs, knownIndex, readIsLegacy, type KnownIndex } from '../../packages/health-core/src/upload-known';
import { appGateFailure, boundedWords, type FailDetail, type UploadFailure } from '../../packages/health-core/src/upload-failure';
import { PHONE_FAIL_TEXT } from '../../packages/health-core/src/upload-text';
import { labStreamAnswer } from '../../packages/health-core/src/upload-answer';
import { choosesReplace, dropLostReplaces, uploadReview, type UploadReview } from '../../packages/health-core/src/upload-review';
import { uploadView } from '../../packages/health-core/src/upload-view';
import { readyFits, uploadListPage, type ListPage } from '../../packages/health-core/src/upload-list-page';
import type { ScreeningPerson } from '../../packages/health-core/src/upload-screening';
import { birthInBounds } from '../../packages/health-core/src/calc-basic';
import { screeningAge } from '../../packages/health-core/src/screening-rules';
import { isSex } from '../../packages/health-core/src/profile-codes';
import type { DocumentFix } from '../../packages/health-core/src/upload-choices';
import { letterBlocks } from './documents';
import { uploadSavePlan } from '../../packages/health-core/src/upload-plan';
import { uploadUsageCounts } from '../../packages/health-core/src/upload-usage';
import { createEmptyFile, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import * as z from '../../packages/health-core/src/zod';
import { readRecord, Refusal, TOO_NEW_RECORD } from './my-data';

// Refusal messages must never echo the input.
export const REFUSAL_WORDS = {
  'invalid-platform': 'The upload was started for an unknown device.',
  'invalid-state': 'The upload could not be read.',
  'invalid-event': 'The upload step could not be read.',
  'invalid-record': 'Your record could not be read.',
  'record-too-new': TOO_NEW_RECORD,
  'engine-error': 'The upload could not go on.',
} as const;
export type UploadRefusalReason = keyof typeof REFUSAL_WORDS;
export const UPLOAD_REFUSAL_REASONS = Object.keys(REFUSAL_WORDS) as UploadRefusalReason[];
export class Refused extends Error {
  constructor(readonly reason: UploadRefusalReason) { super(reason); }
}


export const LOCAL = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cannotAttest') }),
  z.strictObject({ kind: z.literal('attestFailed'), stage: ATTEST_PART, code: ATTEST_PART }),
  // The engine cuts the words. Their length must never cause rejection.
  z.strictObject({ kind: z.literal('refused'), status: z.number().check(z.int(), z.gte(100), z.lte(599)), message: z.string() }),
  z.strictObject({ kind: z.literal('badAnswer') }),
  z.strictObject({ kind: NETWORK_FAILURE }),
]);

// A 429 is the registration limit, not the upload limit.
// Retrying a refusal below 500 can spend registrations.
function localFailure(local: z.infer<typeof LOCAL>): { failure: UploadFailure; detail?: FailDetail } {
  switch (local.kind) {
    case 'cannotAttest': return { failure: 'cannot_attest' };
    case 'attestFailed': return { failure: 'attest_failed', detail: { stage: local.stage, code: local.code } };
    case 'badAnswer': return { failure: 'app_refused', detail: { message: PHONE_FAIL_TEXT.badAnswer } };
    case 'refused': {
      const message = boundedWords(local.message);
      const failure = local.status < 500 ? 'app_refused' : 'server_error';
      return message ? { failure, detail: { message } } : { failure };
    }
    default: return { failure: 'network', detail: { network: local.kind } };
  }
}
export const readFailure = ({ status, body, contentType, local }: { status: number | null; body: string | null; contentType: string | null; local?: z.infer<typeof LOCAL> | undefined }) =>
  (local ? localFailure(local) : appGateFailure(status, body, contentType));

const E = UPLOAD_EVENTS;
// Never trust known, legacy or failure from the app.
const WIRE_EVENT = z.discriminatedUnion('type', [
  E.picked, E.consented, E.listed, E.zipFailed, z.omit(E.hashed, { known: true }), E.hashFailed, E.converted, E.convertFailed,
  z.omit(E.answered, { legacy: true }),
  z.extend(z.omit(E.sendFailed, { failure: true, detail: true }), { status: z.nullable(z.number().check(z.int())), body: maybeText, contentType: maybeText, local: z.optional(LOCAL) }),
  z.strictObject({ type: z.literal('streamEnded'), run: z.number().check(z.int(), z.nonnegative()), id: z.string(), line: maybeText, now: z.string() }),
  // The phone's Save reads erase from its own session.
  E.retry, E.stop, z.extend(E.chose, { change: z.union([PHONE_CHANGE, z.strictObject({ document: webDocumentFix })]) }), z.omit(E.saveStarted, { erase: true }), E.saved, E.saveFailed, E.close, E.discard,
]);
type Wire = z.infer<typeof WIRE_EVENT>;


// Run only the parsed value that passed validation.
function parsed<S extends z.ZodMiniType>(json: string, schema: S, reason: UploadRefusalReason): z.infer<S> {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Refused(reason); }
  const read = schema.safeParse(raw);
  if (!read.success) throw new Refused(reason);
  return read.data;
}
// Reject web-only state whatever platform it claims.
const PHONE_STATE = UPLOAD_STATE.check(z.refine((s) => s.reader === undefined && (!('files' in s)
  || s.files.every((f) => f.status.s !== 'read' || (f.status.choices.columnDays === undefined && f.status.choices.typed === undefined
    && f.status.choices.editUnits === undefined)))));
const answersFit = (x: UploadState | Wire): boolean => ('reviewedFits' in x && x.reviewedFits !== undefined)
  || ('shownFits' in x && x.shownFits !== undefined)
  || ('outcome' in x && x.outcome.labScreenings !== undefined)
  || ('change' in x && 'document' in x.change && fitChoice(x.change.document))
  || ('files' in x && x.files.some((f) => 'status' in f && f.status.s === 'read' && fitChoice(f.status.choices.document)));
const fitChoice = ({ screening, result }: DocumentFix) => screening !== undefined || result !== undefined;
const namesLetters = (x: UploadState | Wire): boolean => 'reviewedLetters' in x && x.reviewedLetters !== undefined;
// `fits` true is an app that draws the FIT row, and `letters` one that also draws a letter's. Any other app keeps the refusals it shipped with.
const undrawn = (x: UploadState | Wire, fits = false, letters = false) => (!fits && answersFit(x)) || (!(fits && letters) && namesLetters(x));
export function readState(json: string, fits = false, letters = false): UploadState {
  const state = parsed(json, PHONE_STATE, 'invalid-state');
  if (undrawn(state, fits, letters)) throw new Refused('invalid-state');
  return state;
}
export const personOf = (record: RoadmapFile, now: string, fits = false, letters = false): ScreeningPerson | undefined => {
  if (!fits) return undefined;
  const { sex } = record.profile;
  return { age: screeningAge(birthInBounds(record.profile, new Date(now)), new Date(now)), sex: isSex(sex) ? sex : undefined, ...(letters && { letters }) };
};

// An empty string means an empty record. Treat the shared cached record as read-only.
export function readUploadRecord(json: string, now: string, deviceId: string): RoadmapFile {
  if (json === '') return createEmptyFile({ deviceId, now });
  try {
    return readRecord(json, now, deviceId);
  } catch (error) {
    throw new Refused(error instanceof Refusal && error.message === TOO_NEW_RECORD ? 'record-too-new' : 'invalid-record');
  }
}

const indexes = new WeakMap<RoadmapFile, KnownIndex>();
function indexOf(record: RoadmapFile): KnownIndex {
  let index = indexes.get(record);
  if (!index) indexes.set(record, (index = knownIndex(record)));
  return index;
}

function engineEvent(state: UploadState, wire: Wire, record: () => RoadmapFile): UploadEvent {
  const legacy = (id: string, extraction: Extract<UploadEvent, { type: 'answered' }>['extraction']) => {
    const file = 'files' in state ? state.files.find((f) => f.id === id) : undefined;
    return file !== undefined && readIsLegacy(record(), uploadFileName(file), extraction);
  };
  switch (wire.type) {
    case 'hashed': return { ...wire, known: knownAs(indexOf(record()), wire.hash) };
    case 'answered': return { ...wire, legacy: legacy(wire.id, wire.extraction) };
    case 'sendFailed': {
      const { status, body, contentType, local, ...rest } = wire;
      return { ...rest, ...readFailure({ status, body, contentType, local }) };
    }
    case 'streamEnded': {
      const { run, id, line, now } = wire;
      const answer = labStreamAnswer(line);
      return 'extraction' in answer
        ? { type: 'answered', run, id, extraction: answer.extraction, legacy: legacy(id, answer.extraction), now }
        : { type: 'sendFailed', run, id, failure: answer.failure, ...(answer.detail ? { detail: answer.detail } : {}) };
    }
    default: return wire;
  }
}

function answer(work: () => unknown): string {
  try {
    return JSON.stringify(work());
  } catch (error) {
    const reason = error instanceof Refused ? error.reason : 'engine-error';
    throw new Refusal(reason, REFUSAL_WORDS[reason]);
  }
}


// Views return no state. Keep only ready ids for the active review until its next step.
const pendingFits = new Map<string, string[]>();
function withShownFits(state: UploadState, page?: ListPage): UploadState {
  if (state.phase !== 'open' && state.phase !== 'saveFailed') return state;
  const ready = page ? readyFits(page) : [];
  if (!ready.length && !pendingFits.size) return state;
  const key = JSON.stringify([state.run, state.started, state.inbox, state.files.map(f => f.id)]);
  const ids = pendingFits.get(key) ?? [];
  const shown = transition(state, { type: 'fitsShown', ids: ids.concat(ready) }).state;
  pendingFits.clear();
  if (page && 'shownFits' in shown && shown.shownFits?.length) pendingFits.set(key, shown.shownFits);
  return shown;
}

export const uploadStart = (platformName: string) => answer(() => {
  const read = platform.safeParse(platformName);
  if (!read.success) throw new Refused('invalid-platform');
  pendingFits.clear();
  return initialUpload(read.data);
});

export const uploadStep = (stateJson: string, eventJson: string, recordJson: string, deviceId: string, fits?: boolean, letters?: boolean) => answer(() => {
  const state = readState(stateJson, fits, letters);
  const wire = parsed(eventJson, WIRE_EVENT, 'invalid-event');
  if (undrawn(wire, fits, letters)) throw new Refused('invalid-event');
  // Use the real clock for migrations. The screen shares the cached record.
  const now = new Date().toISOString();
  const record = () => readUploadRecord(recordJson, now, deviceId);
  const { state: current } = withoutLostReplaces(state, recordJson, record, now);
  const event = engineEvent(current, wire, record);
  return transition(fits ? withShownFits(current) : current, event);
});

// Drop and untick a Replace if another writer moved, corrected or deleted its target.
function withoutLostReplaces(state: UploadState, recordJson: string, record: () => RoadmapFile, now: string): { state: UploadState; review?: UploadReview } {
  // Without a readable record every Replace stands until the next readable record.
  if (recordJson === '' || !choosesReplace(state)) return { state };
  let read: RoadmapFile;
  try { read = record(); } catch { return { state }; }
  return dropLostReplaces(state, read, now);
}

const reviewed = <T,>(make: (state: UploadState, record: RoadmapFile, nowIso: string, review: UploadReview, cloudConnected: boolean, person?: ScreeningPerson) => T) =>
  (stateJson: string, recordJson: string, nowIso: string, cloudConnected: boolean, deviceId: string, fits?: boolean, letters?: boolean) => answer(() => {
    const record = readUploadRecord(recordJson, nowIso, deviceId);
    const { state, review } = withoutLostReplaces(readState(stateJson, fits, letters), recordJson, () => record, nowIso);
    return make(state, record, nowIso, review ?? uploadReview(state, record, nowIso), cloudConnected, personOf(record, nowIso, fits, letters));
  });
// The page keeps engineError for a later call that gives no answer.
export const uploadViewOf = reviewed((state, record, now, review, cloud, person) => {
  const page = person && uploadListPage(state, record, now, review, cloud, person);
  const view = uploadView(state, record, now, review, cloud, undefined, person, phonePlatform());
  if (page) withShownFits(state, page);
  return { ...view, ...(page?.fits && { fits: page.fits }), ...(page?.letterRows && { letters: page.letterRows }), engineError: REFUSAL_WORDS['engine-error'] };
});
export const uploadPlanOf = reviewed((...args) => {
  const plan = uploadSavePlan(...args);
  return { ...plan, documents: plan.documents.map(({ fields, ...row }) => ({
    ...row, fields: { ...fields, blocks: letterBlocks(fields.contentMd, fields.title) },
  })) };
});

export const uploadUsage = (stateJson: string) => answer(() => uploadUsageCounts(readState(stateJson, true, true)));
