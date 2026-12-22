import type { UploadEvent } from '@roadmap/health-core/upload-flow';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';
import { SAVE_FAILED, type UploadEngine, type WebSaving } from '../storage/upload-save-store';
import { recordFailure, writesStopped, type BranchTag } from './error-diagnostics';
import { saveUpload } from './roadmap-data';
import { Sentry } from './sentry';
import { webUploadIO } from './upload-save-io';
import type { Held } from './upload-read';

const reportReread = (err: unknown) => {
  if (!writesStopped(err)) Sentry.captureException(recordFailure(err, 'Upload save failed'), { tags: { area: 'upload-save', branch: 'reread' satisfies BranchTag } });
};

// Use the engine already loaded for the read.
// `complete` must re-read the record because the commit skips the form's screening patch.
export async function sharedSave(engine: UploadEngine, s: WebSaving, held: Held, person: ScreeningPerson | undefined, complete: () => void | Promise<void>): Promise<Extract<UploadEvent, { type: 'saved' | 'saveFailed' }>> {
  const { run, attempt } = s;
  let answer: Awaited<ReturnType<typeof saveUpload>>;
  try {
    answer = await saveUpload(engine, s, new Date().toISOString(), webUploadIO(held), person);
  } catch (err) {
    if (!writesStopped(err)) Sentry.captureException(recordFailure(err, 'Upload save failed'), { tags: { area: 'upload-save', branch: 'commit' satisfies BranchTag } });
    return { type: 'saveFailed', run, attempt, message: SAVE_FAILED };
  }
  // The engine's refusal is for developers only.
  if (!answer.ok) return { type: 'saveFailed', run, attempt, message: SAVE_FAILED };
  // One commit or none. No partial save waits for a re-read.
  // Do not await the re-read. Even if it fails, what saved stays saved.
  try { void Promise.resolve(complete()).catch(reportReread); } catch (err) { reportReread(err); }
  return { type: 'saved', run, attempt, outcome: answer.outcome };
}
