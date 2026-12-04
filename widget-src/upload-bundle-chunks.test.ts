/**
 * US-12 AC33: the upload bundle and its PDF chunk load apart, and each can be
 * fetched again under a `?retry=` URL after a failed fetch. That holds only if
 * neither file imports the other, or any third file, by URL: the browser keeps
 * a module's failed fetch, so a static import of a URL that failed once fails
 * for the rest of the tab. This builds the upload bundle in memory and reads
 * what each emitted file imports.
 */
import { describe, expect, it } from 'vitest';
import { build, type Rollup } from 'vite';
import upload from './vite.config.upload';

// The build cannot depend on the time zone, so CI runs it on the UTC leg only (ci.yml ZONE_FREE_TESTS, TA-W13).
describe.skipIf(process.env.ZONE_FREE_TESTS === 'skip')('the upload bundle and its PDF chunk import nothing by URL (US-12 AC33)', () => {
  it('health-upload.js imports no file statically and the PDF chunk only dynamically; the chunk imports nothing', async () => {
    const result = await build({ ...upload, configFile: false, logLevel: 'silent', build: { ...upload.build, write: false, sourcemap: false } });
    const chunks = (Array.isArray(result) ? result : [result as Rollup.RollupOutput])
      .flatMap((r) => r.output)
      .filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
    expect(chunks.map((c) => c.fileName).sort()).toEqual(['health-upload-pdf-extract.js', 'health-upload.js']);
    const entry = chunks.find((c) => c.fileName === 'health-upload.js')!;
    const pdf = chunks.find((c) => c.fileName === 'health-upload-pdf-extract.js')!;
    expect(entry.imports).toEqual([]);
    expect(entry.dynamicImports).toEqual(['health-upload-pdf-extract.js']);
    expect(pdf.imports).toEqual([]);
    expect(pdf.dynamicImports).toEqual([]);
    expect(pdf.code).not.toMatch(/from\s*["']\.\/health-upload/);
    // A retry after a failed fetch asks for the chunk by its fixed name, beside the bundle.
    // A live template, its count read at each attempt: Vite once froze it to the text "${pdfFailures}".
    expect(/`\.\/health-upload-pdf-extract\.js\?retry=\$\{\w+\}`/.test(entry.code), 'the retry URL').toBe(true);
  }, 120_000);
});
