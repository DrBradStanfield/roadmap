import { originalFile, reviewWindow } from '../lib/inbox-review';
import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { checkLabImportQuota } from '../lib/upload-api';
import { filesCounted, initialUpload, inFlight, transition, type RunRefusal, type UploadEvent, type UploadState } from '@roadmap/health-core/upload-flow';
import type { ReviewedValue } from '@roadmap/health-core/upload-review';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';
import { uploadUsageCounts } from '@roadmap/health-core/upload-usage';
import { UNDATED_PREVIOUS, uploadLimitSignal } from '@roadmap/health-core/lab-extraction';
import type { UnitSystem } from '@roadmap/health-core/units';
import type { UploadReader } from '@roadmap/health-core/upload-rules';
import { UPLOAD_OUTCOME_KEYS, UPLOAD_OUTCOME_MAX, type UploadOutcomeKey } from '@roadmap/health-core/product-events';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { trackProductEvent, type ProductEventMetadata } from '../lib/server-api';
import { UploadError, hasValues, type FileNotice, type FileResult } from '../lib/upload-pipeline';
import { uploadBundle } from '../lib/upload-bundle';
import { Sentry } from '../lib/sentry';
import { recordFailure } from '../lib/error-diagnostics';
import { reportUploadLoadFailure } from '../lib/upload-loader';
import { isDocx, isZip } from '../lib/file-kinds';
import { runEffect, type UploadPort } from '../lib/upload-effects';
import { emptyHeld, hasResults, heldNotices, MAX_FILES, NO_FILES_TEXT, phaseOf, pickedFiles, pickNotices, progressOf, readErrorOf, readOutcome, refusedForKey, type Held } from '../lib/upload-read';
import { sharedSave } from '../lib/upload-shared-save';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { fitRows } from '@roadmap/health-core/upload-plan';
import { getShownErase, recordFileSync } from '../lib/roadmap-data';
import { SAVE_FAILED, type UploadEngine } from '../storage/upload-save-store';
import type { HealthUploadAPI } from '../upload-entry';

export type { UploadPhase } from '../lib/upload-read';
export { MAX_FILES };

// open allows ZIP listing. Before reading or sending files, ready must wait for
// all ZIP listings and every required reader, including PDFs found inside ZIPs.
type Prepared = { run: number; open: Promise<HealthUploadAPI | null>; ready: Promise<HealthUploadAPI | null>; pdf: () => Promise<void>; listed: () => void };

const listingEnded = (s: UploadState, run: number) => s.run !== run || s.phase !== 'open' || !s.files.some((f) => f.status.s === 'unlisted' || f.status.s === 'listing');

const NO_READ = { results: [] as FileResult[], notices: [] as FileNotice[] };

// Send only counts, first-read seconds and closed-list test keys. Never send names, units or values.
// Omit zeros for older servers except firstReadSeconds, where zero means under a second.
function outcomeCounts(picked: number, withValues: number, docx: number, notices: FileNotice[], values: Partial<Record<UploadOutcomeKey, number>> = {}, limitUngradedTests: string[] = []) {
  const counts: Partial<Record<UploadOutcomeKey, number>> = { picked, withValues, docx, ...values };
  for (const n of notices) counts[n.reason] = (counts[n.reason] ?? 0) + (n.count ?? 1);
  const sent = (k: UploadOutcomeKey) => counts[k] !== undefined && (counts[k]! > 0 || k === 'firstReadSeconds');
  return {
    ...Object.fromEntries(UPLOAD_OUTCOME_KEYS.filter(sent).map(k => [k, Math.min(counts[k]!, UPLOAD_OUTCOME_MAX)])),
    ...(limitUngradedTests.length ? { limitUngradedTests } : null),
  };
}

function countRun(s: UploadState, held: Held, results: FileResult[], notices: FileNotice[]) {
  const read = results.filter(r => !r.error);
  const values = {
    undatedPrevious: read.reduce((n, r) => n + [...r.values, ...r.additionalValues].filter(v => v.recordedAt === UNDATED_PREVIOUS).length, 0),
    unitsGuessed: read.reduce((n, r) => n + r.values.filter(v => v.unitGuessed).length, 0),
    unitsRefused: read.reduce((n, r) => n + (r.refusedValues?.length ?? 0), 0),
  };
  const { limitUngradedTests, ...limits } = uploadLimitSignal(read);
  const picked = (s.phase === 'choosing' ? 0 : filesCounted(s.files)) + held.leftOut;
  return outcomeCounts(picked, read.filter(hasValues).length, held.docx, notices, { ...values, ...limits, ...uploadUsageCounts(s) }, limitUngradedTests);
}

export interface UploadFlowOptions {
  unitSystem: UnitSystem;
  // Re-read after the commit, which may have written a screening date.
  onComplete: () => void | Promise<void>;
  // Flush page drafts before reading files.
  onStart?: () => Promise<void>;
  onClose: () => void;
  // Review and Save must use the same age and sex for screening.
  person?: ScreeningPerson;
}

export function useUploadFlow({ unitSystem, onComplete, onStart, onClose, person }: UploadFlowOptions) {
  const reader: UploadReader = SHOPIFY_SURFACE ? 'server' : 'ownKey';
  const [upload, setUpload] = useState<UploadState>(() => initialUpload('web', reader));
  const live = useRef(upload);
  const held = useRef<Held>(emptyHeld());
  const prepared = useRef<Prepared | null>(null);
  const reviewCounts = useRef<ProductEventMetadata | undefined>(undefined);
  const reviewEnded = useRef<number | null>(null);
  const runOutcome = useRef<{ run: number; pending?: ProductEventMetadata } | null>(null);
  const claimOutcome = (run: number) => {
    if (runOutcome.current?.run === run) return false;
    runOutcome.current = { run };
    return true;
  };
  const endReview = useRef((counts: ProductEventMetadata | undefined) => {
    const s = live.current;
    if ('inbox' in s && s.inbox) return;
    if (!counts || reviewEnded.current === s.run || !hasResults(s)) return;
    reviewEnded.current = s.run;
    trackProductEvent('upload_review', counts);
  });
  const [skipArchive, setSkipArchive] = useState(false);
  const engine: UploadEngine = uploadBundle();
  const props = useRef({ unitSystem, onComplete, onStart, person });
  props.current = { unitSystem, onComplete, onStart, person };

  const port = useRef<UploadPort | null>(null);
  if (!port.current) {
    const send = (event: UploadEvent) => {
      const before = live.current;
      const step = transition(before, event);
      if (step.state === before) return;
      live.current = step.state;
      setUpload(step.state);
      const after = step.state;
      const outcome = runOutcome.current;
      if (outcome?.pending && outcome.run === before.run && (after.phase === 'done' || after.phase === 'choosing')) {
        const screeningsSaved = after.phase === 'done' && after.outcome.labScreenings;
        trackProductEvent('upload_outcome', { ...outcome.pending, ...(screeningsSaved && { screeningsSaved }) });
        delete outcome.pending;
      }
      if ((after.phase === 'open' || after.phase === 'failed') && inFlight(after) === 0 && (before.phase === 'choosing' || inFlight(before) > 0)) readEnded(after);
      if (prepared.current && listingEnded(after, prepared.current.run)) prepared.current.listed();
      for (const effect of step.effects) runEffect(port.current!, effect);
    };
    const readEnded = (s: UploadState) => {
      const h = held.current;
      // A missing key must not name or count files.
      if (refusedForKey(s)) return;
      // Try again keeps the run number. Count only the first outcome.
      if (!claimOutcome(s.run)) return;
      const { results, notices } = readOutcome(s, h);
      const counts = countRun(s, h, results, notices);
      if ('files' in s && s.files.some(f => f.status.s === 'read' && f.status.extraction.stoolTests?.length)) {
        const now = new Date().toISOString(), record = recordFileSync() ?? createEmptyFile({ deviceId: 'web', now });
        const offered = fitRows(s, record, now, props.current.person).filter(row => row.screening).length;
        if (offered) {
          runOutcome.current = { run: s.run, pending: { ...('inbox' in s && s.inbox ? {} : counts), screeningsOffered: Math.min(offered, UPLOAD_OUTCOME_MAX) } };
          return;
        }
      }
      if (!('inbox' in s && s.inbox)) trackProductEvent('upload_outcome', counts);
      if (readErrorOf(s) === NO_FILES_TEXT) {
        Sentry.captureException(recordFailure(new UploadError(NO_FILES_TEXT, 'no_files'), 'Upload processing failed'), { tags: { feature: 'upload', uploadErrorCode: 'no_files' } });
        trackProductEvent('upload_extract_failed');
      }
    };
    const refuse = (run: number, reason: RunRefusal) => send({ type: 'runRefused', run, reason });
    const startFailed = (run: number, err: unknown) => {
      if (live.current.run !== run || inFlight(live.current) === 0) return;
      reportUploadLoadFailure(err);
      refuse(run, 'server');
    };
    const begin = (run: number): Prepared => {
      const current = () => live.current.run === run && live.current.phase === 'open';
      const bundle = uploadBundle();
      const picked = [...held.current.files.values()].flatMap((h) => (h.file ? [h.file] : []));
      let pdfLoad: Promise<void> | undefined;
      const pdf = () => (pdfLoad ??= bundle.loadPdfReader());
      let listed!: () => void;
      const allListed = new Promise<void>((resolve) => { listed = resolve; });
      const zipReader = (async () => { if (picked.some((f) => isZip(f) || isDocx(f))) await bundle.loadZipReader(); })();
      const pickedPdf = (async () => { if (picked.some((f) => bundle.isPdf(f))) await pdf(); })();
      // Suppress unhandled rejections if the run is refused before awaiting these.
      zipReader.catch(() => {});
      pickedPdf.catch(() => {});
      const failed = (err: unknown) => { startFailed(run, err); return null; };
      const open = (async () => {
        const quota = await checkLabImportQuota();
        if (!current()) return null;
        if (!quota.allowed) {
          refuse(run, quota.reason === 'quota' ? 'dailyLimit' : 'noKey');
          return null;
        }
        await props.current.onStart?.();
        if (!current()) return null;
        const s = live.current;
        trackProductEvent('upload_started', { count: s.phase === 'open' ? s.files.filter(f => f.status.s !== 'refused').length : 0 });
        await zipReader;
        return current() ? bundle : null;
      })().catch(failed);
      const ready = open.then(async (opened) => {
        if (!opened) return null;
        await Promise.all([allListed, pickedPdf]);
        await pdfLoad;
        return current() ? opened : null;
      }).catch(failed);
      const prep: Prepared = { run, open, ready, pdf, listed };
      if (listingEnded(live.current, run)) listed();
      return prep;
    };
    const prepare = (run: number) => {
      if (prepared.current?.run !== run) prepared.current = begin(run);
      return prepared.current;
    };
    port.current = {
      live: () => live.current,
      held: () => held.current,
      send,
      open: (run) => prepare(run).open,
      prepare: (run) => prepare(run).ready,
      pdfReader: (run) => { prepare(run).pdf().catch(() => {}); },
      reads: new Map(),
      get unitSystem() { return props.current.unitSystem; },
      save: (run, attempt) => {
        const s = live.current;
        if (s.phase !== 'saving' || s.run !== run || s.attempt !== attempt) return;
        const { onComplete: complete, person: shown } = props.current;
        const counts = reviewCounts.current;
        const failed = { type: 'saveFailed' as const, run, attempt, message: SAVE_FAILED };
        void (s.erase === undefined ? Promise.resolve(failed) : sharedSave(uploadBundle(), { ...s, erase: s.erase }, held.current, shown, complete))
          .then((event) => {
            if (event.type === 'saved') endReview.current(counts);
            send(event);
          });
      },
    };
  }
  const { send } = port.current;

  useEffect(() => () => { send({ type: 'discard' }); }, [send]);

  const done = upload.phase === 'done' ? upload : null;
  useEffect(() => {
    if (done && !done.inbox) trackProductEvent('upload_saved', { count: done.outcome.values + done.outcome.documents });
  }, [done]);

  const files = upload.phase === 'choosing' ? null : upload.files;
  const pickHeld = held.current;
  const reading = inFlight(upload) > 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `files` and the pick's held data are what change them
  const { notices } = useMemo(() => (reading ? NO_READ : readOutcome(upload, pickHeld)), [files, pickHeld, reading]);
  const phase = phaseOf(upload);

  const cancel = useCallback(() => {
    const s = live.current;
    if (s.phase === 'open' && inFlight(s) > 0 && claimOutcome(s.run)) {
      trackProductEvent('upload_outcome', outcomeCounts(filesCounted(s.files) + held.current.leftOut, 0, held.current.docx, pickNotices(s, held.current), { cancelled: 1, ...uploadUsageCounts(s) }));
    }
    send({ type: 'discard' });
  }, [send]);

  const close = useCallback(() => {
    const s = live.current;
    if ('inbox' in s && s.inbox) {
      if (s.phase === 'saving') return;
      reviewWindow.finish?.(s.phase === 'done' ? { type: 'saved', outcome: s.outcome } : 'closed');
      delete reviewWindow.finish;
      send({ type: 'discard' });
    }
    const shown = phaseOf(live.current);
    if (shown === 'picking' || shown === 'readFailed' || shown === 'done') {
      send({ type: 'close' });
      setSkipArchive(false);
    }
    onClose();
  }, [onClose, send]);

  const discard = useCallback(() => {
    if (live.current.phase === 'saving') return;
    if ('inbox' in live.current && live.current.inbox) reviewWindow.finish?.('declined');
    delete reviewWindow.finish;
    send({ type: 'discard' });
    setSkipArchive(false);
    onClose();
  }, [onClose, send]);

  const pick = (selectedFiles: FileList | null) => {
    const shown = phaseOf(live.current);
    if (!selectedFiles?.length || (shown !== 'picking' && shown !== 'readFailed')) return;
    const fileArray = Array.from(selectedFiles).slice(0, MAX_FILES);
    send({ type: 'close' });
    held.current = { ...emptyHeld(live.current.run + 1), leftOut: selectedFiles.length - fileArray.length, docx: fileArray.filter(isDocx).length };
    fileArray.forEach((file, i) => held.current.files.set(`f${i}`, { file }));
    send({
      type: 'picked', reviewErase: getShownErase(), needsConsent: false, now: new Date().toISOString(),
      // Some browsers identify DOCX files as ZIP archives. Read them as documents.
      files: fileArray.map((f, i) => ({ id: `f${i}`, name: f.name, bytes: f.size, kind: !isDocx(f) && isZip(f) ? 'zip' : 'file' })),
    });
  };

  const save = useCallback((reviewed: ReviewedValue[], counts: ProductEventMetadata, reviewedFits?: string[]) => {
    const s = live.current;
    if (s.phase !== 'open' && s.phase !== 'saveFailed') return;
    reviewCounts.current = counts;
    send({ type: 'saveStarted', reviewed, reviewedFits, erase: getShownErase() });
  }, [send]);

  const connectInbox = (open: boolean, show: () => void) => {
    reviewWindow.open = (event, originals, end) => {
      if (!open && live.current.phase !== 'choosing') show(); // the upload already under way, hidden until now
      if (open || live.current.phase !== 'choosing') return false;
      const originalsHeld = emptyHeld(live.current.run + 1);
      for (const f of event.files) {
        const original = originals[f.id];
        if (original) originalsHeld.files.set(f.id, { file: originalFile(f.name, original) });
      }
      held.current = originalsHeld;
      reviewWindow.finish = end;
      send(event);
      show();
      return true;
    };
    reviewWindow.discard = () => {
      if (!('inbox' in live.current && live.current.inbox)) return;
      delete reviewWindow.finish;
      send({ type: 'discard' });
      onClose();
    };
    return () => { delete reviewWindow.open; delete reviewWindow.discard; };
  };

  return {
    connectInbox, phase, files: phase === 'readFailed' ? pickedFiles(upload) : [], notices, progress: progressOf(upload),
    heldNotices: heldNotices(upload, pickHeld),
    readError: readErrorOf(upload), reader,
    skipArchive, skipConnect: () => setSkipArchive(true),
    pick, cancel, close, discard, save, endReview: endReview.current,
    upload, send, live, engine,
  };
}
