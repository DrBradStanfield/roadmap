// The iPhone's document save (US-52 AC13d, US-14 AC5): one reviewed file filed as the web
// files it, through health-core's saveDocuments. Split from cloud.ts (file budget); it commits
// through the open cloud session as cloudEdit does.
import { StorageError } from '../../packages/health-core/src/adapter';
import { committedFile, labArchivePayload, saveDocuments, type DocumentPayload, type DocumentSaveIO, type DocumentSavePlan } from '../../packages/health-core/src/document-save';
import { validDay } from '../../packages/health-core/src/record-edits';
import { commit, ERASED, NOT_OPEN, open } from './cloud';
import { refuse, type Refusal } from './guarded-edit';
import { checkArgs } from './contract';
import type { ImportFile } from '../../packages/health-core/src/import-review';
import { readRecord, refused } from './my-data';

/** What the review chose for one file (US-52 AC13d). `mimeType` and
 *  `contentHash` ('sha256-<hex>', the web's sha256Blob format) are the original's
 *  as the review read it; both absent when there is none (a photo, a scan). */
type DocumentChoice = { sourceFileName: string; mimeType: string; contentHash?: string } & (
  | { kind: 'document'; title: string; documentDate: string | null }
  | { kind: 'labArchive'; reportDay: string | null });

/** Document saves, and the shared upload's Save, run one after another, so each plans its refs against
 *  the record as the previous one committed it: two at once would be given the same ref and one
 *  original would overwrite the other. The queue keeps no answer once it has settled. */
let documentQueue: Promise<unknown> = Promise.resolve();
export function oneDocumentSaveAtATime(work: () => Promise<string>): Promise<string> {
  const run = documentQueue.then(work);
  documentQueue = run.then(() => {}, () => {});
  return run;
}

/**
 * File one reviewed file as the web does (US-52 AC13d, US-14 AC5): health-core's
 * `saveDocuments`, the web's one save path. `document`: the letter or other
 * document, with the title and date the review shows. `labArchive`: a lab
 * report's original, as the hidden row the web keeps (`labArchivePayload`).
 *
 * With a cloud open (`erase` is the erase the screen showed) the original goes
 * to the person's cloud first, then the rows are committed the way cloudEdit
 * commits an edit: the phone's copy and its pending marker first, then
 * `RecordSession.edit` with the erase, refused if an erase arrived meanwhile.
 * `original` null with a `contentHash`: the file changed or could not be read
 * since the review read it, so the row is filed without it, with the reviewed
 * bytes' hash (US-14 AC4's metadata-only fallback), and the answer says `stale`.
 * With no cloud (`erase` ''), as on the web off-cloud, no original is kept: the
 * row carries the reviewed bytes' `contentHash` alone, metadata-only (US-14
 * AC10), so a later upload of the same file knows it: a document's text row,
 * or a lab report's archive row (with no hash, a photo or a scan, a lab report
 * files nothing). It is added to `recordJson`, answered for Swift to write to
 * the phone's file. A lab archive row lists no value rows here: this door
 * does not write them (US-14 AC10).
 *
 * Answers `{ ok, record, erase?, saved, unstored, stored, stale }`; a refusal rejects as a Refusal
 * in its words, which the envelope answers as refused (bundle.ts, US-25 AC51).
 * `stored`: the original reached the cloud; null when none was offered to one.
 */
export function documentSave(
  recordJson: string, extractionJson: string, choiceJson: string, original: ArrayBuffer | null, erase: string, nowIso: string, deviceId: string,
): Promise<string> {
  checkArgs('documentSave', arguments);
  // The session it is asked of, taken now: the save keeps to it, however long it waits in the queue.
  const asked = erase ? open : null;
  return oneDocumentSaveAtATime(() => saveOneDocument(asked, recordJson, extractionJson, choiceJson, original, erase, nowIso, deviceId)
    .then((answer) => (answer.ok ? JSON.stringify(answer) : refused(answer))));
}

async function saveOneDocument(
  asked: typeof open, recordJson: string, extractionJson: string, choiceJson: string, original: ArrayBuffer | null, erase: string, nowIso: string, deviceId: string,
): Promise<{ ok: true; record: string } | Refusal> {
  const choice = JSON.parse(choiceJson) as DocumentChoice;
  const extraction = JSON.parse(extractionJson) as ImportFile['result'];
  const at = asked;
  if (erase && (!at || open !== at)) return refuse('not-open', NOT_OPEN);
  if (at?.session.refuses(erase)) return refuse('erased', ERASED);
  // The one gate for originals: kept only in the person's cloud, as on the web
  // (UploadModal strips them off-cloud). The hash is kept either way (US-14 AC10).
  const contentHash = choice.contentHash || undefined;
  const hash = at ? contentHash : undefined;
  const bytes = hash && original && original.byteLength > 0 ? new Uint8Array(original) : null;
  const file = hash ? bytes ?? new Uint8Array(0) : undefined;
  let plan: DocumentSavePlan | null = null;
  const answer = (record: string) => ({
    ok: true as const, record, ...(at ? { erase: at.session.eraseIdentity } : null),
    saved: plan?.saved.length ?? 0, unstored: plan?.unstored ?? 0,
    stored: hash ? !!plan?.saved.some((d) => !!d.fileRef) : null,
    stale: !!hash && !bytes,
  });
  let payload: DocumentPayload<Uint8Array<ArrayBuffer>>;
  if (choice.kind === 'labArchive') {
    if (!contentHash) return answer(at ? JSON.stringify(at.session.file) : recordJson);
    payload = labArchivePayload(choice.sourceFileName, validDay(choice.reportDay, { now: nowIso }), file, { contentHash });
  } else {
    const doc = extraction.classification === 'lab_report' ? null : extraction.document;
    if (!doc) return refuse('not-found', 'This file has no document to save.');
    payload = {
      documentType: doc.classification, title: choice.title || doc.title, documentDate: validDay(choice.documentDate, { now: nowIso }),
      contentMd: doc.contentMarkdown, metadata: doc.metadata, sourceFileName: choice.sourceFileName, file, contentHash,
    };
  }
  const io: DocumentSaveIO<Uint8Array<ArrayBuffer>> = {
    // Hashed by the phone as it read the file: the same bytes it uploads, or none.
    hash: async () => hash!,
    // Asked before every write attempt, retries included (US-11 AC1a): the session closed, or an erase moved.
    stopped: () => !!at && (open !== at || at.session.refuses(erase)),
    write: (ref, data) => (bytes
      ? at!.host.store.writeDocument(ref, new Blob([data], { type: choice.mimeType }))
      : Promise.reject(new StorageError('The original changed or could not be read.', undefined, undefined, undefined, undefined, 'refused'))),
    mimeType: () => choice.mimeType,
  };

  if (!at) {
    const current = readRecord(recordJson, nowIso, deviceId);
    plan = await saveDocuments(current, [payload], io);
    return answer(JSON.stringify(committedFile(current, plan)));
  }

  plan = await saveDocuments(at.session.file, [payload], io);
  // The uploads took time: the session may have closed, or an erase arrived.
  if (open !== at) return refuse('not-open', 'The cloud record closed while this was saving, so it was not saved. Try again.');
  if (at.session.refuses(erase)) return refuse('erased', ERASED);
  if (plan.saved.length > 0) {
    const refusal = commit(at, committedFile(at.session.file, plan), erase, nowIso);
    if (refusal) return refusal;
  }
  return answer(JSON.stringify(at.session.file));
}
