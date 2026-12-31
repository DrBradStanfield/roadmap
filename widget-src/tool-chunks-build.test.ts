/**
 * The tool's lazy chunks, as each build emits them (US-62 AC53, US-12 AC33, AC34). The entry asks for a chunk by
 * name first and, after a failure, for the same file beside it under `?retry=<n>`; a chunk imports the entry only by
 * its plain relative name, so a retried chunk shares the one entry and its React. The upload window's chunk holds the
 * upload code; its PDF reader and JSZip are chunks of their own that import nothing (US-12 AC36). The storefront's chunk names are fixed;
 * Pages hashes them, and the retry asks for the hashed name (lazyChunkNames in vite.shared.ts). Builds both in memory.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { build, type Rollup } from 'vite';
import shopifyProd from './vite.config.shopify-prod';
import standaloneFactory from './vite.config.standalone';
import { lazyChunkNames } from './vite.shared';

type Output = Rollup.OutputChunk | Rollup.OutputAsset;
async function emitted(config: typeof shopifyProd, sourcemap = false): Promise<Output[]> {
  const result = await build({ ...config, configFile: false, logLevel: 'silent', build: { ...config.build, write: false, sourcemap } });
  return (Array.isArray(result) ? result : [result as Rollup.RollupOutput]).flatMap((r) => r.output);
}
const chunks = (out: Output[]) => out.filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
const base = (file: string) => file.slice(file.lastIndexOf('/') + 1);
const has = (chunk: Rollup.OutputChunk, path: string) => Object.keys(chunk.modules).some((id) => id.includes(path));
const literal = (code: string, file: string) => code.split(`import("./${file}")`).length - 1;

function checkLibrary(entry: Rollup.OutputChunk, reader: Rollup.OutputChunk) {
  expect(has(entry, 'library/links.ts')).toBe(true);
  for (const path of ['library/ReadingBlocks.tsx', 'library/FigureStage.tsx', ...['registry', 'waist-height', 'waist-measure', 'blood-pressure', 'apob', 'author', 'arc', 'resolve', 'sample', 'palette', 'playback'].map(name => 'library/figures/' + name + '.ts')]) {
    expect(has(entry, path), path).toBe(false);
    expect(has(reader, path), path).toBe(true);
  }
  for (const name of ['care', 'everyday', 'heart', 'metabolic', 'screening-cancer', 'screening-more', 'reading', 'catalogue']) {
    const path = `library/${name}.ts`;
    expect(has(entry, path), path).toBe(false);
    expect(has(reader, path), path).toBe(true);
  }
}

/** What reads and checks a lab report is in the upload chunk; the entry keeps the zod settings health-core sets as it loads (US-12 AC34). */
function checkReport(entry: Rollup.OutputChunk, upload: Rollup.OutputChunk) {
  for (const name of ['import-review', 'lab-extraction-contract', 'review-slots']) {
    expect(has(entry, `health-core/src/${name}.ts`), `${name}.ts is in the first download: the page takes upload wording from upload-text.ts, and the rest loads with the upload window`).toBe(false);
    expect(has(upload, `health-core/src/${name}.ts`), name).toBe(true);
  }
  expect(entry.code).toContain('jitless:!0,memoizer:');
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** The source a map gives for a (0-based) line and column of the built code: a plain base64-VLQ reading. */
function sourceAt(map: { sources: string[]; mappings: string }, line: number, column: number): string | null {
  let src = 0, found: string | null = null;
  map.mappings.split(';').forEach((row, l) => {
    let col = 0;
    for (const seg of row ? row.split(',') : []) {
      const nums: number[] = [];
      for (let i = 0, shift = 0, value = 0; i < seg.length; i++) {
        const digit = B64.indexOf(seg[i]);
        value += (digit & 31) << shift;
        if (digit & 32) { shift += 5; continue; }
        nums.push(value & 1 ? -(value >> 1) : value >> 1);
        value = 0; shift = 0;
      }
      col += nums[0];
      if (nums.length > 1) src += nums[1];
      if (l === line && col <= column && nums.length > 1) found = map.sources[src];
    }
  });
  return found;
}

// The builds cannot depend on the time zone, so CI runs them on the UTC leg only (ci.yml ZONE_FREE_TESTS, TA-W13).
describe.skipIf(process.env.ZONE_FREE_TESTS === 'skip')('the tool\'s lazy chunks', () => {
  describe('storefront build (fixed names)', () => {
    let out: Output[];
    const chunk = (file: string) => chunks(out).find((c) => c.fileName === file)!;
    beforeAll(async () => { out = await emitted(shopifyProd); }, 180_000);

    it('emits the entry, the history chunk, the upload chunk with its JSZip and PDF chunks, and one stylesheet', () => {
      expect(chunks(out).map((c) => c.fileName).sort()).toEqual(['health-plan-v2-HistoryPanel.js', 'health-plan-v2-LibraryReader.js', 'health-plan-v2-UploadModal.js', 'health-plan-v2-jszip.js', 'health-plan-v2-pdf-extract.js', 'health-plan-v2.js']);
      expect(out.filter((o) => o.type === 'asset' && o.fileName.endsWith('.css')).map((o) => o.fileName)).toEqual(['health-plan-v2.css']);
    });

    it('the entry imports each lazy chunk once by its fixed name, with no preload list, and under ?retry=n (US-62 AC53, US-12 AC34)', () => {
      const entry = chunk('health-plan-v2.js');
      checkLibrary(entry, chunk('health-plan-v2-LibraryReader.js'));
      expect(entry.imports).toEqual([]);
      expect(entry.dynamicImports.sort()).toEqual(['health-plan-v2-HistoryPanel.js', 'health-plan-v2-LibraryReader.js', 'health-plan-v2-UploadModal.js']);
      for (const file of ['health-plan-v2-HistoryPanel.js', 'health-plan-v2-LibraryReader.js', 'health-plan-v2-UploadModal.js']) {
        expect(literal(entry.code, file), file).toBe(1);
        expect(entry.code, file).toContain(`import("./${file}"),[])`); // no deps: nothing asked of the store's root
        expect(entry.code, file).toContain(`"${file}"`);
      }
      expect(/\?retry=\$\{\w+\}/.test(entry.code), 'the retry URL').toBe(true);
    });

    it('the history and upload chunks import only the entry, by its plain name (US-62 AC53, US-12 AC34)', () => {
      for (const file of ['health-plan-v2-HistoryPanel.js', 'health-plan-v2-LibraryReader.js', 'health-plan-v2-UploadModal.js']) {
        const c = chunk(file);
        expect(c.imports, file).toEqual(['health-plan-v2.js']);
        expect(c.code, file).toMatch(/^(?:var [^;]*;)*import\s*\{[^}]*\}\s*from\s*"\.\/health-plan-v2\.js";/);
        expect(c.code, file).not.toMatch(/health-plan-v2\.js[?#]/);
      }
    });

    it('the upload window, its flow and the engine are in the upload chunk, not the entry (US-12 AC34)', () => {
      const entry = chunk('health-plan-v2.js'), upload = chunk('health-plan-v2-UploadModal.js');
      for (const path of ['components/UploadModal.tsx', 'components/UploadReviewList.tsx', 'hooks/useUploadFlow.ts', 'lib/upload-review-counts.ts', 'src/upload-entry.ts']) {
        expect(has(upload, path), path).toBe(true);
        expect(has(entry, path), path).toBe(false);
      }
      checkReport(entry, upload);
    });

    it('JSZip is a chunk of its own, asked for by name with no preload list and under ?retry=n; it imports only the entry, by its plain name (US-12 AC36)', () => {
      const upload = chunk('health-plan-v2-UploadModal.js'), jszip = chunk('health-plan-v2-jszip.js');
      expect(literal(upload.code, 'health-plan-v2-jszip.js')).toBe(1);
      expect(upload.code).toContain('import("./health-plan-v2-jszip.js"),[])'); // nothing asked of the store's root
      expect(upload.code).toContain('"health-plan-v2-jszip.js"');
      for (const c of [upload, chunk('health-plan-v2.js')]) expect(has(c, 'node_modules/jszip'), c.fileName).toBe(false);
      expect(has(jszip, 'node_modules/jszip')).toBe(true);
      // The CommonJS helpers come from the entry, already loaded.
      expect(jszip.imports).toEqual(['health-plan-v2.js']);
      expect(jszip.code).toMatch(/^import\s*\{[^}]*\}\s*from\s*"\.\/health-plan-v2\.js";/);
      expect(jszip.dynamicImports).toEqual([]);
    });

    it('the upload chunk reads a PDF through its own chunk, by name and under ?retry=n; the PDF chunk imports nothing (US-12 AC33)', () => {
      const upload = chunk('health-plan-v2-UploadModal.js'), pdf = chunk('health-plan-v2-pdf-extract.js');
      expect(upload.dynamicImports.sort()).toEqual(['health-plan-v2-jszip.js', 'health-plan-v2-pdf-extract.js']);
      expect(literal(upload.code, 'health-plan-v2-pdf-extract.js')).toBe(1);
      expect(upload.code).toContain('"health-plan-v2-pdf-extract.js"');
      // The retry: the entry's retryUrl, beside this chunk's own URL, with a live count.
      expect(upload.code.match(/import\([\w$]+\(import\.meta\.url,[\w$]+,[\w$]+\)\)/g)).toHaveLength(2); // the PDF reader's and JSZip's
      expect(has(upload, 'pdfjs-dist')).toBe(false);
      expect(has(pdf, 'pdfjs-dist')).toBe(true);
      expect(pdf.imports).toEqual([]);
      expect(pdf.dynamicImports).toEqual([]);
    });
  });

  describe('Pages build (hashed names)', () => {
    let out: Output[];
    // With source maps on, as the Pages build ships them.
    beforeAll(async () => { out = await emitted(standaloneFactory({ command: 'build', mode: 'production' }), true); }, 180_000);

    it('ships the print styles without the product overlay or report subscription on Pages', () => {
      const entry = chunks(out).find(c => c.isEntry)!;
      expect(entry.code.includes('.hr-report .education')).toBe(true);
      expect(entry.map?.sources.some(path => path.endsWith('us-products.ts'))).toBe(false);
      expect(entry.code.includes('klaviyoCapture')).toBe(false);
    });

    it('each retry asks for the chunk\'s real hashed name: the history chunk, the upload chunk, its PDF and JSZip chunks (US-62 AC53, US-12 AC34, AC36)', () => {
      const all = chunks(out);
      const lazy = (name: string) => all.find((c) => c.isDynamicEntry && c.name === name)!;
      const entry = all.find((c) => c.isEntry)!;
      const [history, library, upload, pdf, jszip] = ['HistoryPanel', 'LibraryReader', 'UploadModal', 'pdf-extract', 'jszip'].map(lazy);
      for (const c of [history, library, upload, pdf, jszip]) expect(base(c.fileName)).toMatch(new RegExp(`^${c.name}-[\\w-]{8}\\.js$`));
      expect(entry.code).toContain(`"${base(library.fileName)}"`);
      expect(library.imports).toEqual([entry.fileName]);
      checkLibrary(entry, library);
      expect(entry.code).toContain(`"${base(history.fileName)}"`);
      expect(entry.code).toContain(`"${base(upload.fileName)}"`);
      expect(upload.code).toContain(`"${base(pdf.fileName)}"`);
      expect(upload.code).toContain(`"${base(jszip.fileName)}"`);
      for (const c of all) expect(c.code, c.fileName).not.toMatch(/"health-plan-v2-(?:HistoryPanel|LibraryReader|UploadModal|pdf-extract|jszip)\.js"/);
      expect(upload.imports).toEqual([entry.fileName]);
      checkReport(entry, upload);
      expect(pdf.imports).toEqual([]);
      expect(jszip.imports).toEqual([entry.fileName]);
    });

    it('the rewritten names leave the source maps in step: code after a rewritten name still maps to its own source', () => {
      const all = chunks(out);
      const entry = all.find((c) => c.isEntry)!;
      const upload = all.find((c) => c.isDynamicEntry && c.name === 'UploadModal')!;
      const at = entry.code.indexOf(`import("./${base(upload.fileName)}")`);
      const before = entry.code.slice(0, at).split('\n');
      expect(sourceAt(entry.map as unknown as { sources: string[]; mappings: string }, before.length - 1, before[before.length - 1].length)).toMatch(/src\/upload-import\.ts$/);
    });
  });

  it('a lazy chunk no retry names fails the build (lazyChunkNames)', async () => {
    // A synthetic entry that imports a lazy chunk by name, with no retry literal for it anywhere.
    const files: Record<string, string> = { 'virtual:entry': 'import("virtual:lazy").then((m) => console.log(m.x));', 'virtual:lazy': 'export const x = 1;' };
    const fixture = { name: 'fixture', enforce: 'pre' as const, resolveId: (id: string) => (id in files ? `\0${id}` : null), load: (id: string) => files[id.slice(1)] ?? null };
    const failure = await build({ configFile: false, logLevel: 'silent', plugins: [fixture, lazyChunkNames()], build: { write: false, rollupOptions: { input: 'virtual:entry' } } })
      .then(() => 'built', (err: unknown) => String(err));
    expect(failure).toMatch(/no retry names the lazy chunk/);
  }, 60_000);
});
