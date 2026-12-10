/**
 * US-09: the README's "Verifying this yourself" says the health record is written only by the adapters in
 * `widget-src/src/storage/`. This pins the three ways web code writes it today: the device copy under its
 * localStorage key, the Dropbox and Google Drive record writes (health-core helpers the adapters call), and
 * an HTTP PUT (the GitHub and WebDAV adapters). Each may appear only in its listed adapter files, and every
 * listed file must sit in `widget-src/src/storage/`. A new user of any item is a change to its list.
 * A comment naming a helper counts; the key counts only as a quoted string.
 * A source scan guards against accident, not intent: a record copied under a new key, or a write built
 * from strings, gets past it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionFiles, ROOT } from './file-size-baseline.mjs';

const ADAPTERS = 'widget-src/src/storage/';
// test-helpers files load only under vitest and never ship, so they are not scanned.
const web = productionFiles()
  .map(([f]) => String(f))
  .filter((f) => /^widget-src\/(src|standalone)\//.test(f) && !f.includes('.test-helpers.'))
  .map((f) => ({ f, text: readFileSync(join(ROOT, f), 'utf8') }));
const using = (pattern: RegExp) => web.filter(({ text }) => pattern.test(text)).map(({ f }) => f).sort();

const WRITERS: Array<[string, RegExp, string[]]> = [
  ["the record's localStorage key", /['"`]health_roadmap_file_v2/, [`${ADAPTERS}local-storage-adapter.ts`]],
  ['a Dropbox or Google Drive record write', /\b(?:dropboxWrite|writeDriveRecord|driveCreateFile|driveUpdateFile|driveUpdateIfVersion)\b/,
    [`${ADAPTERS}drive.ts`, `${ADAPTERS}dropbox.ts`]],
  ['an HTTP PUT', /method:\s*['"`]PUT['"`]/, [`${ADAPTERS}github.ts`, `${ADAPTERS}webdav.ts`]],
];

describe('US-09: only the storage adapters write the health record', () => {
  it.each(WRITERS)('%s appears only in its listed files', (_name, pattern, files) => {
    expect(using(pattern)).toEqual(files);
  });

  it('every listed file is a storage adapter the scan reads', () => {
    const listed = WRITERS.flatMap(([, , files]) => files);
    expect(listed.filter((f) => !f.startsWith(ADAPTERS) || !web.some((w) => w.f === f))).toEqual([]);
  });
});
