import { waiting, type InboxState, type Original } from './cloud-inbox';
import type { RoadmapFile } from './roadmap-file';
import { transition, type UploadFile, type UploadState } from './upload-flow';
import { uploadReview } from './upload-review';
import type { UploadPlatform } from './upload-rules';
import { uploadSave, type UploadSaveIO, type UploadSaveResult } from './upload-save';
import type { ScreeningPerson } from './upload-screening';

type Book = Extract<InboxState, { phase: 'idle' }>['book'];
export interface InboxSave {
  platform: UploadPlatform;
  person?: ScreeningPerson;
  writeOriginal: UploadSaveIO<Uint8Array>['write'];
  commit(apply: Extract<UploadSaveResult, { ok: true }>['commit'], erase: string, current: () => boolean): Promise<boolean>;
}

function uploadRun(book: Book, platform: UploadPlatform, originals?: Readonly<Record<string, Original>>): UploadState {
  const reviews = waiting(book);
  const files = reviews.map(({ sha256, file, result }): UploadFile => ({
    id: sha256, name: file.name, hash: sha256, bytes: result.bytes, pages: result.pages,
    ...(originals && !originals[sha256] ? { original: false } : {}),
    status: { s: 'read', extraction: result.extraction, choices: result.choices },
  }));
  const started = reviews[0].result.at;
  return { phase: 'open', files, platform, run: 1, started, firstRead: started };
}

export function inboxReview(book: Book, platform: UploadPlatform, record: RoadmapFile, now: string) {
  const upload = uploadRun(book, platform);
  return { upload, review: uploadReview(upload, record, now) };
}

export async function saveInbox(io: InboxSave, { book, originals, reviewed }: Extract<InboxState, { phase: 'keeping' }>,
  record: RoadmapFile, now: string, current: () => boolean) {
  const upload = uploadRun(book, io.platform, originals);
  const { state } = transition(upload, { type: 'saveStarted', reviewed, erase: book.erase });
  const saved = await uploadSave(state, record, now, true, {
    now: () => now,
    holds: id => !!originals[id],
    original: id => originals[id]?.bytes ?? null,
    mimeType: id => originals[id]?.mimeType ?? '',
    stopped: () => !current(),
    write: async (ref, bytes, id) => {
      if (!current()) throw Error();
      await io.writeOriginal(ref, bytes, id);
    },
  }, io.person);
  return current() && saved.ok && io.commit(saved.commit, book.erase, current);
}
