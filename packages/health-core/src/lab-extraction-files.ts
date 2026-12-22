import { LAB_CATALOG, resolveLabCatalogEntry } from './lab-catalog';
import { METRIC_TYPES } from './validation';
import { uploadLimitUngraded } from './lab-limits';
import { METRIC_TO_FIELD } from './mappings';
import { cutText } from './chat-history';
import type { AdditionalLabValue, ExtractedValue } from './lab-extraction-contract';

export const IMPORTABLE_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'] as const;
export const FOLDER_IMPORT_EXTENSIONS = [...IMPORTABLE_EXTENSIONS, '.zip'] as const;

/** JSZip's streaming reader, which its typings leave undeclared. */
interface EntryStream {
  on(event: 'data', handler: (chunk: Uint8Array) => void): EntryStream;
  on(event: 'end', handler: () => void): EntryStream;
  on(event: 'error', handler: (error: Error) => void): EntryStream;
  pause(): EntryStream;
  resume(): EntryStream;
}

/** Inflates a JSZip entry up to `cap` bytes; returns null if exceeded to block ZIP bombs. */
export function inflateCapped(entry: object, cap: number): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let stopped = false;
    const stream = (entry as { internalStream(type: 'uint8array'): EntryStream }).internalStream('uint8array');
    stream.on('data', (chunk) => {
      if (stopped) return;
      size += chunk.byteLength;
      if (size > cap) {
        stopped = true;
        stream.pause();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    stream.on('error', (error) => (stopped ? undefined : reject(error)));
    stream.on('end', () => {
      if (stopped) return;
      const out = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) { out.set(c, at); at += c.byteLength; }
      resolve(out);
    });
    stream.resume();
  });
}

export const MAX_FILE_NAME_LENGTH = 255;

/**
 * Without an archived original, `sourceFileName` (zip/member) is the dedup key.
 * Hash the whole name to reduce collisions after truncation.
 */
export function zipMemberName(zipName: string, memberPath: string): string {
  const zip = fileNameLine(zipName);
  const member = fileNameLine(memberPath);
  const full = `${zip}/${member}`;
  if (full.length <= MAX_FILE_NAME_LENGTH) return full;
  let hash = 0x811c9dc5;
  for (let i = 0; i < full.length; i++) hash = Math.imul(hash ^ full.charCodeAt(i), 0x01000193);
  const tail = `~${(hash >>> 0).toString(16).padStart(8, '0')}/${member}`;
  return tail.length >= MAX_FILE_NAME_LENGTH
    ? tail.slice(0, 10) + keepEnd(tail, MAX_FILE_NAME_LENGTH - 10)
    : cutText(zip, MAX_FILE_NAME_LENGTH - tail.length) + tail;
}

/** Must stay identical to `oneLine` in plan.ts so web and connector produce the same dedup key. */
export function fileNameLine(text: string): string {
  return text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '').replace(/[\n\u2028\u2029]+/g, ' ');
}

/** At most `n` UTF-16 units without splitting a surrogate pair. */
function keepEnd(text: string, n: number): string {
  const cut = text.slice(-n);
  return /^[\uDC00-\uDFFF]/.test(cut) ? cut.slice(1) : cut;
}

const JUNK_PATTERNS = ['__macosx/', '.ds_store', 'thumbs.db'];

/** Excludes macOS/Windows archive junk and dotfiles at any depth. */
export function isImportableEntryName(name: string, extensions: readonly string[] = IMPORTABLE_EXTENSIONS): boolean {
  const lower = name.toLowerCase();
  if (JUNK_PATTERNS.some((pattern) => lower.includes(pattern))) return false;
  if (lower.split('/').some((part) => part.startsWith('.'))) return false;
  return extensions.some((ext) => lower.endsWith(ext));
}

/** Closed allowlist for `upload_outcome` telemetry so no free text, value, unit or date leaks. */
export const LIMIT_TEST_WORDS: readonly string[] = [...new Set([...METRIC_TYPES, ...LAB_CATALOG.map(e => e.key), 'other'])];

function limitTestWord(metricOrName: string): string {
  if ((METRIC_TYPES as readonly string[]).includes(metricOrName)) return metricOrName;
  return resolveLabCatalogEntry(metricOrName)?.key ?? 'other';
}

/** Telemetry counts and allowlisted test keys for limit values; never includes values, comparators or printed names. */
export function uploadLimitSignal(results: ReadonlyArray<{
  values: ReadonlyArray<Pick<ExtractedValue, 'metric' | 'valueSI' | 'comparator'>>;
  additionalValues: ReadonlyArray<Pick<AdditionalLabValue, 'name' | 'value' | 'comparator' | 'referenceLow' | 'referenceHigh'>>;
}>): { valuesLimit: number; valuesLimitUngraded: number; limitUngradedTests: string[] } {
  let valuesLimit = 0;
  const ungraded: string[] = [];
  for (const r of results) {
    for (const v of r.values) {
      if (!v.comparator) continue;
      valuesLimit++;
      if (uploadLimitUngraded({ comparator: v.comparator, field: METRIC_TO_FIELD[v.metric], valueSI: v.valueSI })) ungraded.push(limitTestWord(v.metric));
    }
    for (const v of r.additionalValues) {
      if (!v.comparator) continue;
      valuesLimit++;
      const word = limitTestWord(v.name);
      if (uploadLimitUngraded({ comparator: v.comparator, field: word === 'egfr' ? 'labEgfr' : undefined, value: v.value, referenceLow: v.referenceLow, referenceHigh: v.referenceHigh })) ungraded.push(word);
    }
  }
  return { valuesLimit, valuesLimitUngraded: ungraded.length, limitUngradedTests: [...new Set(ungraded)].sort() };
}
