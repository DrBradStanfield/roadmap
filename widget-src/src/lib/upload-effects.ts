import { isDocx } from './file-kinds';
import { originalFile } from './inbox-review';
import { uploadBundle } from './upload-bundle';
import { inboxRead } from '@roadmap/health-core/inbox-read';
import type { InboxPorts } from '@roadmap/health-core/inbox-session';
import type { UploadEffect, UploadEvent, UploadState } from '@roadmap/health-core/upload-flow';
import { isUploadFailure, type UploadFailure } from '@roadmap/health-core/upload-failure';
import { knownAs, type Known } from '@roadmap/health-core/upload-known';
import { webExtraction } from '@roadmap/health-core/upload-web-answer';
import type { UnifiedExtractionResult } from '@roadmap/health-core/lab-extraction';
import type { UnitSystem } from '@roadmap/health-core/units';
import type { UploadErrorCode } from './api-types';
import { labImport } from './upload-api';
import { sha256Blob } from './archive-payloads';
import { isLegacyUpload, uploadKnownIndex } from './roadmap-data';
import { readPages, shortName } from './upload-pipeline';
import { fileNameOf, type Held } from './upload-read';
// Keep this import type-only. Load the engine through lib/upload-bundle.ts.
import type { HealthUploadAPI } from '../upload-entry';

export interface UploadPort {
  live: () => UploadState;
  held: () => Held;
  send: (event: UploadEvent) => void;
  /** Quota check, draft flush and JSZip load once per run. Null blocks reading. */
  open: (run: number) => Promise<HealthUploadAPI | null>;
  /** Wait for open, all ZIP listings and any PDF reader load. Null blocks reading. */
  prepare: (run: number) => Promise<HealthUploadAPI | null>;
  /** Start the run's one PDF reader load before reporting a ZIP with a PDF as listed. */
  pdfReader: (run: number) => void;
  /** In-flight requests keyed by file id. */
  reads: Map<string, AbortController>;
  unitSystem: UnitSystem;
  save: (run: number, attempt: number) => void;
}

// Never start or answer work for a stopped, cancelled or superseded run.
function still(port: UploadPort, run: number, id: string, stage: string) {
  const s = port.live();
  return s.phase === 'open' && s.run === run ? s.files.find((f) => f.id === id && f.status.s === stage) : undefined;
}

const asFailure = (code: UploadErrorCode | undefined): UploadFailure => (isUploadFailure(code) ? code : 'server_error');

// Take a fresh index on the first hash of each pick so prior saves and deletes count.
// Skip extraction for known files. Save missing originals with archiveOnly.
function knownOnWeb(held: Held, hash: string): Known | null {
  held.known ??= uploadKnownIndex();
  return knownAs(held.known, hash);
}

const holdsPdf = (upload: HealthUploadAPI, entries: { name: string }[]) => entries.some((e) => upload.isPdf(new File([], e.name)));

async function list(port: UploadPort, run: number, id: string): Promise<void> {
  const upload = await port.open(run);
  const zip = port.held().files.get(id)?.file;
  if (!upload || !zip || !still(port, run, id, 'listing')) return;
  const entries = await upload.getZipEntries(zip).catch(() => null);
  if (!still(port, run, id, 'listing')) return;
  if (!entries) return port.send({ type: 'zipFailed', run, zip: id });
  if (holdsPdf(upload, entries)) port.pdfReader(run);
  const held = port.held().files;
  held.delete(id);
  const members = entries.map(({ name, entry, bytes }, i) => {
    held.set(`${id}/${i}`, { entry });
    return { id: `${id}/${i}`, name, bytes: bytes ?? 0 }; // A missing ZIP entry size is checked when the member is opened.
  });
  port.send({ type: 'listed', run, zip: id, members });
}

async function hash(port: UploadPort, run: number, id: string): Promise<void> {
  if (!await port.prepare(run)) return;
  const f = still(port, run, id, 'hashing');
  const h = port.held().files.get(id);
  if (!f || !h) return;
  let digest = '';
  try {
    // Do not cache inflated blobs here. Waiting entries do not count against conversion slots.
    const bytes = h.file ?? await h.entry!.async('blob');
    // Over the size limit there is no hash, and convert gives the reason.
    if (bytes) digest = await sha256Blob(bytes);
  } catch {
    if (still(port, run, id, 'hashing')) port.send({ type: 'hashFailed', run, id });
    return;
  }
  if (still(port, run, id, 'hashing')) port.send({ type: 'hashed', run, id, hash: digest, known: digest ? knownOnWeb(port.held(), digest) : null });
}

async function convert(port: UploadPort, run: number, id: string): Promise<void> {
  const upload = await port.prepare(run);
  const f = still(port, run, id, 'converting');
  const h = port.held().files.get(id);
  if (!upload || !f || !(h?.file || h?.entry)) return;
  let file: File;
  try {
    const bytes = h.file ?? await h.entry!.async('blob');
    if (!bytes) {
      h.note = { name: fileNameOf(f), reason: 'tooLarge' };
      throw new Error('Over the size limit');
    }
    // Keep the File with its result for the archive.
    file = h.file ??= new File([bytes], shortName(f.name));
  } catch {
    if (still(port, run, id, 'converting')) port.send({ type: 'convertFailed', run, id, reason: 'unreadable' });
    return;
  }
  // Load the PDF reader before the file's read timeout starts.
  if (upload.isPdf(file)) {
    const loaded = await upload.loadPdfReader().then(() => true, () => false);
    if (!still(port, run, id, 'converting')) return;
    if (!loaded) return port.send({ type: 'convertFailed', run, id, reason: 'unreadable' });
  }
  const read = await readPages(upload, fileNameOf(f), file);
  if (!still(port, run, id, 'converting')) return;
  if (read.pages.length) {
    h.pages = read.pages;
    port.send({ type: 'converted', run, id, pages: read.pages.length, truncated: read.truncated });
  } else {
    if (read.note) h.note = read.note;
    port.send({ type: 'convertFailed', run, id, reason: read.failed ?? 'unreadable' });
  }
}

async function send(port: UploadPort, effect: Extract<UploadEffect, { type: 'send' }>): Promise<void> {
  const { run, id, flags } = effect;
  const f = still(port, run, id, 'sending');
  const h = port.held().files.get(id);
  if (!f || !h?.pages) return;
  const reading = new AbortController();
  port.reads.set(id, reading);
  const answer = await sendPages(h.pages, port.unitSystem, { signal: reading.signal, flags });
  if (port.reads.get(id) === reading) port.reads.delete(id);
  if (!still(port, run, id, 'sending')) return;
  const extraction = answer.failure ? null : webExtraction(answer.extraction);
  if (!extraction) return port.send({ type: 'sendFailed', run, id, failure: answer.failure ?? 'server_error' });
  delete h.pages; // Only failed sends need pages for retry.
  const name = fileNameOf(f);
  port.send({ type: 'answered', run, id, extraction, legacy: isLegacyUpload(name, extraction), now: new Date().toISOString() });
}

export function runEffect(port: UploadPort, effect: UploadEffect): void {
  switch (effect.type) {
    case 'list': void list(port, effect.run, effect.id); return;
    case 'hash': void hash(port, effect.run, effect.id); return;
    case 'convert': void convert(port, effect.run, effect.id); return;
    case 'send': void send(port, effect); return;
    case 'abort':
      for (const id of effect.ids) port.reads.get(id)?.abort();
      return;
    case 'forget': {
      const held = port.held();
      if (held.run !== effect.run) return;
      for (const id of effect.ids) {
        const h = held.files.get(id);
        if (!h) continue;
        delete h.file; delete h.entry; delete h.pages;
        // Notes stay for review and the done screen.
        if (!h.note) held.files.delete(id);
      }
      return;
    }
    case 'save': port.save(effect.run, effect.attempt);
  }
}

async function sendPages(...args: Parameters<typeof labImport>) {
  const { result, errorCode } = await labImport(...args).catch(() => ({ result: null, errorCode: undefined }));
  return result ? { extraction: result as unknown as UnifiedExtractionResult } : { failure: asFailure(errorCode) };
}

type Read = InboxPorts['read'];
export async function readInbox(units: UnitSystem, info: Parameters<Read>[1], original: Parameters<Read>[2],
  { inbox, current, timeoutMs, permitted }: Parameters<Read>[3]): ReturnType<Read> {
  const abort = new AbortController();
  let hidden = document.hidden;
  const { answer, drop } = inboxRead({ current, timeoutMs, hidden: () => hidden }, async wanted => {
    const upload = uploadBundle();
    const file = originalFile(info.name, original);
    if (upload.isPdf(file)) await upload.loadPdfReader();
    if (isDocx(file)) await upload.loadZipReader();
    if (!await permitted() || !wanted()) return { failure: 'dropped' };
    const read = await readPages(upload, info.name, file);
    if (!await permitted() || !wanted()) return { failure: 'dropped' };
    if (!read.pages.length) return { failure: read.failed === 'timeout' ? 'timeout' : 'unreadable' };
    const sent = await sendPages(read.pages, units, { signal: abort.signal, inbox });
    return { ...sent, pages: { count: read.pages.length, truncated: read.truncated } };
  }, () => abort.abort());
  const hide = () => { hidden ||= document.hidden; };
  document.addEventListener('visibilitychange', hide);
  window.addEventListener('pagehide', drop);
  try { return await answer; }
  finally {
    document.removeEventListener('visibilitychange', hide);
    window.removeEventListener('pagehide', drop);
  }
}
