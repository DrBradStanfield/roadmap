// Values, documents, originals' rows and screening dates must land together in one session.edit.
import { busyWait } from '@roadmap/health-core/adapter';
import { writeMakesFolders } from '@roadmap/health-core/document-save';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { RecordSession } from '@roadmap/health-core/record-session';
import type { UploadState } from '@roadmap/health-core/upload-flow';
import type { SavedOutcome, UploadSaveIO } from '@roadmap/health-core/upload-save';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';
import { recordFailure, writesStopped, type BranchTag, type OpTag } from '../lib/error-diagnostics';
import { Sentry } from '../lib/sentry';
// Type only. The engine stays in the upload window's lazy chunk.
import type { HealthUploadAPI } from '../upload-entry';

// Read bytes only at write time so a ZIP member inflates then.
export type Original = () => Promise<Blob>;
export type UploadEngine = Pick<HealthUploadAPI, 'uploadSave' | 'uploadReview'>;
export type WebUploadIO = Omit<UploadSaveIO<Original>, 'write' | 'stopped'>;
// Inbox pins consent at review. Hand uploads pin the erase at Save.
export type WebSaving = Extract<UploadState, { phase: 'saving' }> & { erase: string };

export const SAVE_FAILED = 'Failed to save. Please try again.';

// `added` includes only new vitals, never corrections.
export type UploadSaveAnswer =
  | { ok: true; outcome: SavedOutcome; added: ApiMeasurement[] }
  | { ok: false; reason: 'not-saving' | 'not-ready' | 'erased' | 'no-record'; message: string };

const ERASED = { ok: false, reason: 'erased', message: SAVE_FAILED } as const;

// Tags only, never a name, a value or the bytes. Do not report a log-off refusal.
function reportUnstored(error: unknown, backend: string): void {
  if (writesStopped(error)) return;
  console.warn('Document file not stored');
  Sentry.captureException(recordFailure(error, 'Document file not stored'), { tags: { area: 'cloud-sync', op: 'write-document' satisfies OpTag, backend } });
}

export interface OriginalsCloud { write(ref: string, blob: Blob): Promise<void>; backend: string }

export async function saveUploadThrough(
  session: RecordSession, cloud: OriginalsCloud, engine: UploadEngine, s: WebSaving, now: string, cloudConnected: boolean, io: WebUploadIO, person?: ScreeningPerson,
): Promise<UploadSaveAnswer> {
  // An erase can land while originals upload. Check before every write, including retries, and at commit.
  const { erase } = s;
  const stopped = () => session.refuses(erase, s.inbox?.account);
  if (stopped()) return ERASED;
  const retrying = new Map<string, Blob>();
  const busy = new Set<string>();
  const out = await engine.uploadSave(s, session.file, now, cloudConnected, {
    ...io,
    makesFolders: writeMakesFolders(cloud.backend),
    stopped,
    // Rethrow failed reads and writes so the engine counts the original as unstored and keeps only its hash.
    write: async (ref, original) => {
      let bytes: Blob;
      try {
        bytes = retrying.get(ref) ?? await original();
      } catch (error) {
        Sentry.captureException(recordFailure(error, 'Upload save failed'), { tags: { area: 'upload-save', branch: 'original' satisfies BranchTag } });
        throw error;
      }
      // An erase during a ZIP member's inflate must send nothing.
      if (stopped()) throw new Error('erase moved');
      try {
        await cloud.write(ref, bytes);
      } catch (error) {
        // A busy refusal may still succeed on retry. Report it as unstored only if it never lands.
        if (stopped()) throw error;
        if (busyWait(error) === null) reportUnstored(error, cloud.backend);
        else {
          retrying.set(ref, bytes);
          if (!busy.has(ref)) Sentry.captureException(recordFailure(error, 'Document write busy'), { tags: { area: 'cloud-sync', op: 'write-document-busy' satisfies OpTag, backend: cloud.backend } });
          busy.add(ref);
        }
        throw error;
      }
    },
    settled: (ref) => { retrying.delete(ref); },
    onWriteError: (error) => {
      if (busyWait(error) !== null && !stopped()) reportUnstored(error, cloud.backend);
    },
  }, person);
  if (!out.ok) return out;
  const before = new Set(session.file.measurements.map((m) => m.id));
  let landed: ReturnType<typeof out.commit> | null = null;
  // Commit to the current record to keep edits made while the originals uploaded.
  if (!session.edit((file) => (landed = out.commit(file)).file, erase, s.inbox?.account) || !landed) return ERASED;
  const { outcome } = landed as ReturnType<typeof out.commit>;
  const added = session.file.measurements.filter((m) => !before.has(m.id) && m.status === 'active' && !m.correctsId) as unknown as ApiMeasurement[];
  return { ok: true, outcome, added };
}
