import { fileNameLine, MAX_FILE_NAME_LENGTH, zipMemberName } from './lab-extraction';
import type { FailDetail, UploadFailure } from './upload-failure';
import { choose, NO_CHOICES, untick } from './upload-choices';
import { fileVerdict, requestFlags, UPLOAD_LIMITS, zipMemberVerdict, type UploadPlatform, type UploadReader } from './upload-rules';
import { FILE_NOTICE_TEXT, LEFT_OUT_TEXT, UPLOAD_TEXT } from './upload-text';
import type { FailReason, FileStage, FileStatus, Open, Pick, PickedFile, RunRefusal, UploadEffect, UploadEvent, UploadFile, UploadState, UploadStep } from './upload-flow-types';
export type * from './upload-flow-types';

export const RETRYABLE: Record<FailReason, boolean> = {
  unreadable: false, bytesUnreadable: true, zipUnreadable: false, zipEmpty: false, timeout: true, busy: true, inboxLimit: false, dailyLimit: false, declined: false, tooLong: false, server: true, network: true,
  keyRefused: false, noCredit: false, keyRateLimit: true, noKey: false,
  appRefused: false, tooLarge: false, cannotAttest: false, attestFailed: true,
};
const SEND_FAILURE: Record<UploadFailure, FailReason> = {
  inbox_limit: 'inboxLimit', rate_limit: 'dailyLimit', busy: 'busy', server_error: 'server', network: 'network', refused: 'declined', too_long: 'tooLong',
  key_refused: 'keyRefused', no_credit: 'noCredit', key_rate_limit: 'keyRateLimit',
  app_refused: 'appRefused', too_large: 'tooLarge', cannot_attest: 'cannotAttest', attest_failed: 'attestFailed',
};
// The dedup key of a document with no original.
export const uploadFileName = (f: { name: string; zip?: string }): string =>
  (f.zip !== undefined ? zipMemberName(f.zip, f.name) : fileNameLine(f.name).slice(0, MAX_FILE_NAME_LENGTH));
export function initialUpload(platform: UploadPlatform, reader?: UploadReader): UploadState {
  return { phase: 'choosing', platform, ...readerOf({ reader }), run: 0 };
}


const IN_FLIGHT: readonly FileStage[] = ['unlisted', 'listing', 'waiting', 'hashing', 'hashed', 'converting', 'ready', 'sending'];
const UNSENT: readonly FileStage[] = IN_FLIGHT.filter((s) => s !== 'sending');

export function inFlight(s: UploadState): number {
  return s.phase === 'open' ? idsIn(s.files, IN_FLIGHT).length : 0;
}
// The view must also check that the plan would write something.
export function saveEnabled(s: UploadState): boolean {
  return s.phase === 'open' && inFlight(s) === 0;
}


const same = (state: UploadState): UploadStep => ({ state, effects: [] });
const idsIn = (files: UploadFile[], stages: readonly FileStage[]) => files.filter((f) => stages.includes(f.status.s)).map((f) => f.id);
const forget = (run: number, ids: string[]): UploadEffect[] => (ids.length ? [{ type: 'forget', run, ids }] : []);
const abort = (run: number, ids: string[]): UploadEffect[] => (ids.length ? [{ type: 'abort', run, ids }] : []);
const readerOf = ({ reader }: { reader?: UploadReader | undefined }) => (reader ? { reader } : {});
const pickOf = ({ shownFits, inbox, platform, reader, run, files, started, firstRead }: Pick): Pick => ({ ...(shownFits?.length && { shownFits }), ...(inbox && { inbox }), platform, ...readerOf({ reader }), run, files, started, firstRead });
const failed = (f: UploadFile, reason: FailReason, attempt = 0, detail?: FailDetail): UploadFile =>
  ({ ...f, status: { s: 'failed', reason, attempt, ...(detail ? { detail } : {}) } });
const dailyLimited = (f: UploadFile) => f.status.s === 'failed' && f.status.reason === 'dailyLimit';

const NAMED_PAST_LIMIT = 50;
export const filesCounted = (files: readonly UploadFile[]): number =>
  files.reduce((n, f) => n + (f.status.s === 'refused' && f.status.more ? f.status.more : 1), 0);

function admit(platform: UploadPlatform, picked: PickedFile[], zip?: string) {
  const files: UploadFile[] = [];
  const hidden: string[] = [];
  for (const p of picked) {
    const member = zip !== undefined ? zipMemberVerdict(p.name, platform) : 'keep';
    if (member === 'hidden') { hidden.push(p.id); continue; }
    const verdict = member === 'keep' ? fileVerdict({ name: p.name, bytes: p.bytes, kind: p.kind, platform }) : member;
    const base = { id: p.id, name: p.name, bytes: p.bytes, hash: null, pages: null, ...(zip !== undefined ? { zip } : {}), ...(p.original === false ? { original: false as const } : {}) };
    const status: FileStatus = verdict !== 'keep' ? { s: 'refused', verdict: verdict === 'tooLarge' ? 'tooLarge' : 'unsupported' }
      : p.kind === 'zip' ? { s: 'unlisted' } : { s: 'waiting' };
    files.push({ ...base, status });
  }
  return { files, hidden };
}

function opening(run: number, files: UploadFile[], hidden: string[] = []): UploadEffect[] {
  return forget(run, [...idsIn(files, ['refused']), ...hidden]);
}

// A hashed file is uncounted. The platform must not hold its bytes between hashing and converting.
function pump(s: Open, effects: UploadEffect[]): UploadStep {
  const limits = UPLOAD_LIMITS[s.platform];
  let listing = idsIn(s.files, ['listing']).length;
  let hashing = idsIn(s.files, ['hashing']).length;
  let converting = idsIn(s.files, ['converting']).length;
  let sending = idsIn(s.files, ['sending']).length;
  const out = [...effects];
  const files = s.files.map((f): UploadFile => {
    if (f.status.s === 'unlisted' && listing < limits.listsInFlight) {
      listing++;
      out.push({ type: 'list', run: s.run, id: f.id });
      return { ...f, status: { s: 'listing' } };
    }
    if (f.status.s === 'waiting' && hashing < limits.convertsInFlight) {
      hashing++;
      out.push({ type: 'hash', run: s.run, id: f.id });
      return { ...f, status: { s: 'hashing' } };
    }
    if (f.status.s === 'hashed' && converting < limits.convertsInFlight) {
      converting++;
      out.push({ type: 'convert', run: s.run, id: f.id });
      return { ...f, status: { s: 'converting' } };
    }
    if (f.status.s === 'ready' && sending < limits.sendsInFlight) {
      sending++;
      out.push({ type: 'send', run: s.run, id: f.id, attempt: f.status.attempt, flags: requestFlags(s.platform) });
      return { ...f, status: { s: 'sending', attempt: f.status.attempt } };
    }
    return f;
  });
  return { state: { ...s, files }, effects: out };
}

function fileStep(s: UploadState, e: { id: string }, from: FileStage, update: (f: UploadFile, s: Open) => [UploadFile, UploadEffect[]]): UploadStep {
  if (s.phase !== 'open') return same(s);
  const file = s.files.find((f) => f.id === e.id);
  if (!file || file.status.s !== from) return same(s);
  const [next, effects] = update(file, s);
  return pump({ ...s, files: s.files.map((f) => (f.id === e.id ? next : f)) }, effects);
}

function answered(s: UploadState, e: Extract<UploadEvent, { type: 'answered' }>): UploadStep {
  const step = fileStep(s, e, 'sending', (f) => e.legacy
    ? [{ ...f, status: { s: 'known', as: 'legacy', archiveOnly: false } }, forget(e.run, [f.id])]
    : [{ ...f, status: { s: 'read', extraction: e.extraction, choices: NO_CHOICES } }, []]);
  const st = step.state;
  if (st === s || st.phase !== 'open' || st.firstRead !== null) return step;
  return { ...step, state: { ...st, firstRead: e.now } };
}

// Sends in flight finish at the daily limit. Nothing may be sent again.
function sendFailed(s: UploadState, e: Extract<UploadEvent, { type: 'sendFailed' }>): UploadStep {
  if (s.phase !== 'open') return same(s);
  const file = s.files.find((f) => f.id === e.id);
  if (!file || file.status.s !== 'sending') return same(s);
  const { attempt } = file.status;
  const reason = SEND_FAILURE[e.failure];
  const limited = reason === 'dailyLimit' || s.files.some(dailyLimited);
  const own = limited && RETRYABLE[reason] ? 'dailyLimit' : reason;
  const files = s.files.map((f): UploadFile => {
    if (f.id === e.id) return failed(f, own, attempt, own === reason ? e.detail : undefined);
    if (!limited) return f;
    if (UNSENT.includes(f.status.s)) return failed(f, 'dailyLimit');
    return f.status.s === 'failed' && RETRYABLE[f.status.reason] ? failed(f, 'dailyLimit', f.status.attempt) : f;
  });
  const dropped = files.flatMap((f, i) => {
    const before = s.files[i];
    return dailyLimited(f) && before && !dailyLimited(before) ? [f.id] : [];
  });
  return pump({ ...s, files }, forget(s.run, dropped));
}

export const badZip = (f: UploadFile) => f.status.s === 'failed' && (f.status.reason === 'zipUnreadable' || f.status.reason === 'zipEmpty');
function settled(step: UploadStep): UploadStep {
  const st = step.state;
  return st.phase === 'open' && st.files.every(badZip) ? { ...step, state: { ...pickOf(st), phase: 'failed', refused: null } } : step;
}

function zipFailed(s: UploadState, e: Extract<UploadEvent, { type: 'zipFailed' }>): UploadStep {
  const step = fileStep(s, { id: e.zip }, 'listing', (f) => [failed(f, 'zipUnreadable', 0, e.reason && { message: UPLOAD_TEXT.zipTooLarge }), forget(e.run, [f.id])]);
  return step.state === s ? step : settled(step);
}

function listed(s: UploadState, e: Extract<UploadEvent, { type: 'listed' }>): UploadStep {
  if (s.phase !== 'open') return same(s);
  const zip = s.files.find((f) => f.id === e.zip);
  if (zip?.status.s !== 'listing') return same(s);
  const added = admit(s.platform, e.members.map((m) => ({ ...m, kind: 'file' })), zip.name);
  if (added.files.every((f) => f.status.s === 'refused' && f.status.verdict === 'unsupported')) {
    const empty = failed(zip, 'zipEmpty');
    const dropped = forget(e.run, [zip.id, ...e.members.map((m) => m.id)]);
    return settled(pump({ ...s, files: s.files.map((f) => (f === zip ? empty : f)) }, dropped));
  }
  const limits = UPLOAD_LIMITS[s.platform];
  let room = limits.filesPerPick - s.files.filter((f) => f !== zip && f.status.s !== 'refused' && !badZip(f)).length;
  const seen = { readable: 0, refused: 0 };
  const named: UploadFile[] = [];
  const more: UploadFile[] = [];
  for (const f of added.files) (seen[f.status.s === 'refused' ? 'refused' : 'readable']++ < limits.zipMembers + NAMED_PAST_LIMIT ? named : more).push(f);
  const members = named.map((f): UploadFile => (f.status.s === 'refused' ? f : room-- > 0 ? f : { ...f, status: { s: 'refused', verdict: 'tooMany' } }));
  if (more.length) {
    members.push({ id: `${zip.id}:more`, name: LEFT_OUT_TEXT.name(more.length), bytes: 0, hash: null, pages: null, status: { s: 'refused', verdict: 'tooMany', more: more.length } });
  }
  // The ZIP's bytes stay: its members are read from them.
  return pump({ ...s, files: s.files.flatMap((f) => (f === zip ? members : [f])) }, opening(e.run, members, [...added.hidden, ...more.map((f) => f.id)]));
}

function stop(s: Open): UploadStep {
  const halted = idsIn(s.files, IN_FLIGHT);
  if (!halted.length) return same(s);
  const files = s.files.map((f): UploadFile => (IN_FLIGHT.includes(f.status.s) ? { ...f, status: { s: 'stopped' } } : f));
  return { state: { ...s, files }, effects: [...abort(s.run, idsIn(s.files, ['sending'])), ...forget(s.run, halted)] };
}

function runRefused(s: Open, reason: RunRefusal): UploadStep {
  const halted = idsIn(s.files, IN_FLIGHT);
  const files = s.files.map((f): UploadFile => (IN_FLIGHT.includes(f.status.s) ? failed(f, reason) : f));
  return { state: { ...pickOf({ ...s, files }), phase: 'failed', refused: reason }, effects: [...abort(s.run, idsIn(s.files, ['sending'])), ...forget(s.run, halted)] };
}

function leave(s: Exclude<UploadState, { phase: 'choosing' }>): UploadStep {
  const choosing: UploadState = { phase: 'choosing', platform: s.platform, ...readerOf(s), run: s.run };
  if (s.phase === 'failed' || s.phase === 'done') return same(choosing);
  return { state: choosing, effects: [...abort(s.run, idsIn(s.files, ['sending'])), ...forget(s.run, s.files.map((f) => f.id))] };
}

function save(s: Pick, attempt: number, { reviewed, reviewedFits, reviewedLetters, erase }: Extract<UploadEvent, { type: 'saveStarted' }>): UploadStep {
  erase = s.inbox?.erase ?? erase;
  return { state: { ...pickOf(s), phase: 'saving', attempt, ...(reviewed ? { reviewed } : {}), ...(reviewedFits && { reviewedFits }), ...(reviewedLetters && { reviewedLetters }), ...(erase !== undefined ? { erase } : {}) }, effects: [{ type: 'save', run: s.run, attempt }] };
}

const retries = (f: UploadFile, id: string) => f.status.s === 'failed' && RETRYABLE[f.status.reason] && (id === 'all' || f.id === id);

export function transition(s: UploadState, e: UploadEvent): UploadStep {
  if ('run' in e && e.run !== s.run) return same(s);
  switch (e.type) {
    case 'alreadyRead':
      if (s.phase !== 'choosing' || !e.files.length || e.files.some(f => f.status.s !== 'read')) return same(s);
      return same({ ...s, phase: 'open', inbox: { account: e.account, erase: e.erase }, files: e.files, run: s.run + 1, started: e.now, firstRead: e.now });
    case 'picked': {
      if (s.phase !== 'choosing' || !e.files.length) return same(s);
      const run = s.run + 1;
      const { files, hidden } = admit(s.platform, e.files);
      const pick: Pick = { platform: s.platform, ...readerOf(s), run, files, started: e.now, firstRead: null };
      // When consent is required, nothing runs before it, not even a hash.
      if (e.needsConsent) return same({ ...pick, phase: 'consent' });
      return pump({ ...pick, phase: 'open' }, opening(run, files, hidden));
    }
    case 'consented':
      return s.phase === 'consent' ? pump({ ...s, phase: 'open' }, opening(s.run, s.files)) : same(s);
    case 'listed': return listed(s, e);
    case 'zipFailed': return zipFailed(s, e);
    case 'hashed':
      return fileStep(s, e, 'hashing', (f) => {
        if (!e.known) return [{ ...f, hash: e.hash, status: { s: 'hashed' } }, []];
        // An archive-only file keeps its bytes so Save can file the original behind the held row.
        const known: UploadFile = { ...f, hash: e.hash, status: { s: 'known', ...e.known } };
        return [known, e.known.archiveOnly ? [] : forget(e.run, [f.id])];
      });
    case 'hashFailed':
      return fileStep(s, e, 'hashing', (f) => [failed(f, 'bytesUnreadable', 0, e.reason && { message: UPLOAD_TEXT[e.reason] }), []]);
    case 'converted':
      return fileStep(s, e, 'converting', (f) => [{ ...f, pages: { count: e.pages, truncated: e.truncated, ...(e.pageCut ? { pageCut: true } : {}) }, status: { s: 'ready', attempt: 1 } }, []]);
    case 'convertFailed':
      return fileStep(s, e, 'converting', (f) => {
        const reason = e.reason;
        if (reason === 'unreadable' || reason === 'timeout') return [failed(f, reason), []];
        const message = reason === 'tooLarge' || reason === 'heic' ? FILE_NOTICE_TEXT[reason] : UPLOAD_TEXT[reason];
        return [failed(f, 'unreadable', 0, { message }), []];
      });
    case 'answered': return answered(s, e);
    case 'sendFailed': return sendFailed(s, e);
    case 'runRefused': return s.phase === 'open' ? runRefused(s, e.reason) : same(s);
    case 'retry': {
      if (s.phase !== 'open' || !s.files.some((f) => retries(f, e.id))) return same(s);
      // Keep the pages after a failed send for retry.
      const back = (f: UploadFile, attempt: number): FileStatus => (f.hash === null ? { s: 'waiting' } : f.pages === null ? { s: 'hashed' } : { s: 'ready', attempt: attempt + 1 });
      const files = s.files.map((f): UploadFile => (!retries(f, e.id) || f.status.s !== 'failed' ? f : { ...f, status: back(f, f.status.attempt) }));
      return pump({ ...s, files }, []);
    }
    case 'stop': return s.phase === 'open' ? stop(s) : same(s);
    case 'fitsShown': {
      if (s.phase !== 'open' && s.phase !== 'saveFailed') return same(s);
      const ids = new Set(s.shownFits);
      for (const id of e.ids) ids.add(id);
      return ids.size === (s.shownFits?.length ?? 0) ? same(s) : same({ ...s, shownFits: [...ids] });
    }
    case 'chose': {
      const file = s.phase === 'open' || s.phase === 'saveFailed' ? s.files.find((f) => f.id === e.id) : undefined;
      if ((s.phase !== 'open' && s.phase !== 'saveFailed') || file?.status.s !== 'read') return same(s);
      const choices = choose(file.status.choices, e.change, e.now, file.status.extraction);
      if (!choices) return same(s);
      const pick = pickOf(s);
      const before = file.status.choices.document, after = choices.document;
      if (pick.shownFits && (before.date !== after.date || before.result !== after.result || before.screening !== after.screening)) {
        pick.shownFits = pick.shownFits.filter(id => id !== e.id);
      }
      return same({ ...pick, phase: 'open', files: s.files.map((f) => (f === file ? { ...file, status: { ...file.status, choices } } : f)) });
    }
    case 'replacesLost': {
      if (s.phase !== 'open' && s.phase !== 'saveFailed') return same(s);
      // A lost Replace must not write the value without the person's say.
      let changed = false;
      const files = s.files.map((f): UploadFile => {
        if (f.status.s !== 'read') return f;
        const refs = e.lost.filter((l) => l.id === f.id && f.status.s === 'read' && f.status.choices.replace[l.ref] !== undefined).map((l) => l.ref);
        if (!refs.length) return f;
        changed = true;
        return { ...f, status: { ...f.status, choices: refs.reduce(untick, f.status.choices) } };
      });
      return changed ? same({ ...pickOf(s), phase: 'open', files }) : same(s);
    }
    case 'saveStarted':
      if (s.phase === 'saveFailed') return save(s, s.attempt + 1, e);
      return s.phase === 'open' && saveEnabled(s) ? save(s, 1, e) : same(s);
    case 'saved':
      if (s.phase !== 'saving' || s.attempt !== e.attempt) return same(s);
      return { state: { ...pickOf(s), phase: 'done', outcome: e.outcome }, effects: forget(s.run, s.files.map((f) => f.id)) };
    case 'saveFailed':
      return s.phase === 'saving' && s.attempt === e.attempt ? same({ ...pickOf(s), phase: 'saveFailed', attempt: s.attempt, message: e.message }) : same(s);
    case 'close': {
      if (s.phase === 'choosing' || s.phase === 'saving' || s.phase === 'saveFailed') return same(s);
      if (s.phase === 'open' && s.files.some((f) => f.status.s === 'read')) return same(s);
      return leave(s);
    }
    case 'discard': return s.phase === 'choosing' || (s.phase === 'saving' && !s.inbox) ? same(s) : leave(s);
  }
}
