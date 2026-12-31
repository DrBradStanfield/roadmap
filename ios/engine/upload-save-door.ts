// Nothing is logged; a refusal's words never carry a value, a name or a hash.
import { writeMakesFolders } from '../../packages/health-core/src/document-save';
import { uploadSave, type UploadSaveIO } from '../../packages/health-core/src/upload-save';
import { UPLOAD_LIMITS } from '../../packages/health-core/src/upload-rules';
import * as z from '../../packages/health-core/src/zod';
import { commit, ERASED, NOT_OPEN, open } from './cloud';
import { oneDocumentSaveAtATime } from './cloud-documents';
import { refuse, type Refusal } from './guarded-edit';
import { refused } from './my-data';
import { isArrayBuffer } from './contract-wire';
import { personOf, readState, readUploadRecord, Refused, REFUSAL_WORDS } from './upload-doors';

const SAVE_WORDS = { ...REFUSAL_WORDS, 'invalid-originals': 'The upload\'s files could not be read.', 'not-open': NOT_OPEN, erased: ERASED };
const refusal = (reason: keyof typeof SAVE_WORDS) => refuse(reason, SAVE_WORDS[reason]);

/** fileId → the original's MIME type, for each file whose bytes Swift holds. */
const ORIGINALS = z.record(z.string(), z.string());
/** Returns an ArrayBuffer of the original's bytes, or null when Swift holds none. */
export type OriginalReader = (fileId: string) => unknown;

/** Runs in the same queue as documentSave so each Save plans its refs against the last committed record. */
export function uploadSaveRun(
  stateJson: string, recordJson: string, erase: string, nowIso: string, deviceId: string,
  originalsJson: string, readOriginal: OriginalReader, fits?: boolean, letters?: boolean,
): Promise<string> {
  // Capture the open session before queueing so a Save never writes to a later session, even at the same erase.
  const asked = erase ? open : null;
  return oneDocumentSaveAtATime(() => save(asked, stateJson, recordJson, erase, nowIso, deviceId, originalsJson, readOriginal, fits, letters)
    .catch((error) => refusal(error instanceof Refused ? error.reason : 'engine-error'))
    .then((answer) => (answer.ok ? JSON.stringify(answer) : refused(answer))));
}

async function save(
  at: typeof open, stateJson: string, recordJson: string, erase: string, nowIso: string, deviceId: string,
  originalsJson: string, readOriginal: OriginalReader, fits?: boolean, letters?: boolean,
): Promise<{ ok: true; record: string; erase?: string; outcome: object } | Refusal> {
  const state = readState(stateJson, fits, letters);
  let mimeTypes: Record<string, string>;
  try { mimeTypes = ORIGINALS.parse(JSON.parse(originalsJson)); } catch { return refusal('invalid-originals'); }
  const inbox = 'inbox' in state ? state.inbox : undefined;
  if (inbox) erase = inbox.erase;
  if (erase && (!at || open !== at)) return refusal('not-open');
  const cap = UPLOAD_LIMITS[state.platform].fileBytes;
  const gone = () => (open !== at ? refusal('not-open') : at!.session.refuses(erase, inbox?.account) ? refusal('erased') : null);
  const io: UploadSaveIO<ArrayBuffer> = {
    holds: (fileId) => Object.hasOwn(mimeTypes, fileId),
    // Only store a nonempty ArrayBuffer within the per-file cap.
    // The row keeps the hash even when the original cannot be stored.
    original: (fileId) => {
      const bytes = readOriginal(fileId);
      return isArrayBuffer(bytes) && bytes.byteLength > 0 && bytes.byteLength <= cap ? bytes : null;
    },
    mimeType: (fileId) => mimeTypes[fileId] ?? '',
    makesFolders: !!at && writeMakesFolders(at.host.store.id),
    // Check before every write attempt. Never write another original after erase or session close.
    stopped: () => gone() !== null,
    write: (ref, bytes, fileId) => at!.host.store.writeDocument(ref, new Blob([bytes], { type: io.mimeType(fileId) })),
  };
  if (!at) {
    const phone = readUploadRecord(recordJson, nowIso, deviceId);
    const out = await uploadSave(state, phone, nowIso, false, io, personOf(phone, nowIso, fits, letters));
    if (!out.ok) return out;
    const { file, outcome } = out.commit(phone);
    return { ok: true, record: JSON.stringify(file), outcome };
  }
  const refusedBefore = gone();
  if (refusedBefore) return refusedBefore;
  const out = await uploadSave(state, at.session.file, nowIso, true, io, personOf(at.session.file, nowIso, fits, letters));
  if (!out.ok) return out;
  const refusedAfter = gone();
  if (refusedAfter) return refusedAfter;
  // Commit onto the session's current record so edits that landed during upload are kept.
  const current = at.session.file;
  const { file, outcome } = out.commit(current);
  if (file !== current) {
    const notCommitted = commit(at, file, erase, nowIso);
    if (notCommitted) return notCommitted;
  }
  return { ok: true, record: JSON.stringify(at.session.file), erase: at.session.eraseIdentity, outcome };
}
