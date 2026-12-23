import { StorageError } from '../../packages/health-core/src/adapter';
import { committedFile, labArchivePayload, saveDocuments, type DocumentPayload, type DocumentSaveIO, type DocumentSavePlan } from '../../packages/health-core/src/document-save';
import { validDay } from '../../packages/health-core/src/record-edits';
import { commit, ERASED, NOT_OPEN, open } from './cloud';
import { refuse, type Refusal } from './guarded-edit';
import { checkArgs } from './contract';
import type { ImportFile } from '../../packages/health-core/src/import-review';
import { readRecord, refused } from './my-data';

// contentHash is 'sha256-<hex>' for the original as the review read it.
type DocumentChoice = { sourceFileName: string; mimeType: string; contentHash?: string } & (
  | { kind: 'document'; title: string; documentDate: string | null }
  | { kind: 'labArchive'; reportDay: string | null });

// Document saves and shared uploads must share this queue. Two at once
// would get the same ref and one original would overwrite the other.
let documentQueue: Promise<unknown> = Promise.resolve();
export function oneDocumentSaveAtATime(work: () => Promise<string>): Promise<string> {
  const run = documentQueue.then(work);
  documentQueue = run.then(() => {}, () => {});
  return run;
}

// Pass the erase the screen showed, or '' off-cloud. With a cloud and a hash,
// a null original means the file changed or could not be read since review.
export function documentSave(
  recordJson: string, extractionJson: string, choiceJson: string, original: ArrayBuffer | null, erase: string, nowIso: string, deviceId: string,
): Promise<string> {
  checkArgs('documentSave', arguments);
  // Keep the session the save was asked of, however long it waits in the queue.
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
  // Keep originals only in the person's cloud. Keep the hash either way.
  const contentHash = choice.contentHash || undefined;
  const hash = at ? contentHash : undefined;
  const bytes = hash && original && original.byteLength > 0 ? new Uint8Array(original) : null;
  const file = hash ? bytes ?? new Uint8Array(0) : undefined;
  let plan: DocumentSavePlan | null = null;
  const answer = (record: string) => ({
    ok: true as const, record, ...(at ? { erase: at.session.eraseIdentity } : null),
    saved: plan?.saved.length ?? 0, unstored: plan?.unstored ?? 0,
    // stored is null off-cloud or without a hash. A stale original counts as false.
    stored: hash ? !!plan?.saved.some((d) => !!d.fileRef) : null,
    stale: !!hash && !bytes,
  });
  let payload: DocumentPayload<Uint8Array<ArrayBuffer>>;
  if (choice.kind === 'labArchive') {
    // A lab archive writes no value rows.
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
    // Check before every write attempt, retries included.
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
  if (open !== at) return refuse('not-open', 'The cloud record closed while this was saving, so it was not saved. Try again.');
  if (at.session.refuses(erase)) return refuse('erased', ERASED);
  if (plan.saved.length > 0) {
    const refusal = commit(at, committedFile(at.session.file, plan), erase, nowIso);
    if (refusal) return refusal;
  }
  return answer(JSON.stringify(at.session.file));
}
