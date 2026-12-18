/**
 * US-09: the README's "Verifying this yourself" says the health record is written only by the adapters in
 * `widget-src/src/storage/`. This pins the three ways web code writes it today: the device copy under its
 * localStorage key, the Dropbox and Google Drive record writes (health-core helpers the adapters call), and
 * an HTTP PUT (the GitHub and WebDAV adapters). Each may appear only in its listed adapter files, and every
 * listed file must be one of the README's five adapters. A new user of any item is a change to its list.
 * A comment naming a helper counts; the key counts only as a quoted string. A read counts too: read the
 * device copy through its adapter.
 * The registry names the key for log-off clearing and writes nothing. Importing the adapter there would
 * create a cycle. Only the local adapter may use the registry's fileKey helper outside the registry.
 * A source scan guards against accident, not intent. These get past it: a copy under a new key (localStorage,
 * sessionStorage, IndexedDB); a key or method in a variable or built from strings, or a shared fetch helper
 * taking the method; XMLHttpRequest; a raw Dropbox upload POST or Drive PATCH; an exported key or a renamed
 * re-export of a helper; and files the scan skips (untracked, .jsx, the inline script in index.html, GENERATED).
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

const LOCAL_ADAPTER = `${ADAPTERS}local-storage-adapter.ts`;
const WRITERS: Array<[string, RegExp, string[]]> = [
  ['a Dropbox or Google Drive record write', /\b(?:dropboxWrite|writeDriveRecord|driveCreateFile|driveUpdateFile|driveUpdateIfVersion)\b/,
    [`${ADAPTERS}drive.ts`, `${ADAPTERS}dropbox.ts`]],
  ['an HTTP PUT', /method:\s*['"`]PUT['"`]/i, [`${ADAPTERS}github.ts`, `${ADAPTERS}webdav.ts`]],
];

describe('US-09: only the storage adapters write the health record', () => {
  it("the record's localStorage key appears only in its listed files", () => {
    const registry = 'widget-src/src/lib/browser-keys.ts';
    expect(using(/['"`]health_roadmap_file_v2/)).toEqual([registry]);
    expect(using(/\bfileKey\b/)).toEqual([registry, LOCAL_ADAPTER]);
    expect(using(/\b(?:localStorage|sessionStorage|setItem|safeSetItem|setJson)\b/)).not.toContain(registry);
  });

  it.each(WRITERS)('%s appears only in its listed files', (_name, pattern, files) => {
    expect(using(pattern)).toEqual(files);
  });

  it('every listed file is a storage adapter the scan reads', () => {
    const listed = [LOCAL_ADAPTER, ...WRITERS.flatMap(([, , files]) => files)];
    const named = ['dropbox.ts', 'drive.ts', 'github.ts', 'webdav.ts', 'local-storage-adapter.ts'].map((n) => ADAPTERS + n);
    expect(listed.filter((f) => !named.includes(f))).toEqual([]);
    expect(listed.filter((f) => !f.startsWith(ADAPTERS) || !web.some((w) => w.f === f))).toEqual([]);
  });
});
