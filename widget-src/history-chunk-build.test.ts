/**
 * US-62 AC53: the storefront tool's history chunk, as the build emits it. The entry asks for the chunk
 * by its fixed name first and, after a failure, for the same file under `?retry=<n>`; the chunk imports
 * the entry only by its plain relative name, so a retried chunk shares the one entry and its React.
 * Builds the tool bundle in memory.
 */
import { describe, expect, it } from 'vitest';
import { build, type Rollup } from 'vite';
import shopifyProd from './vite.config.shopify-prod';

// The build cannot depend on the time zone, so CI runs it on the UTC leg only (ci.yml ZONE_FREE_TESTS, TA-W13).
describe.skipIf(process.env.ZONE_FREE_TESTS === 'skip')('the tool\'s history chunk (US-62 AC53)', () => {
  it('the entry imports the chunk by its fixed name and under ?retry=n; the chunk imports only the entry, by name', async () => {
    const result = await build({ ...shopifyProd, configFile: false, logLevel: 'silent', build: { ...shopifyProd.build, write: false, sourcemap: false } });
    const chunks = (Array.isArray(result) ? result : [result as Rollup.RollupOutput])
      .flatMap((r) => r.output)
      .filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
    expect(chunks.map((c) => c.fileName).sort()).toEqual(['health-plan-v2-HistoryPanel.js', 'health-plan-v2.js']);
    const entry = chunks.find((c) => c.fileName === 'health-plan-v2.js')!;
    const history = chunks.find((c) => c.fileName === 'health-plan-v2-HistoryPanel.js')!;
    expect(entry.dynamicImports).toEqual(['health-plan-v2-HistoryPanel.js']);
    // One literal import, the first attempt; the retry asks for the chunk's fixed name under a live count.
    expect(entry.code.split('import("./health-plan-v2-HistoryPanel.js")')).toHaveLength(2);
    expect(entry.code).toContain('"health-plan-v2-HistoryPanel.js"');
    expect(/\?retry=\$\{\w+\}/.test(entry.code), 'the retry URL').toBe(true);
    expect(history.imports).toEqual(['health-plan-v2.js']);
    expect(history.code).toMatch(/^(?:var [^;]*;)*import\s*\{[^}]*\}\s*from\s*"\.\/health-plan-v2\.js";/);
    expect(history.code).not.toMatch(/health-plan-v2\.js[?#]/);
  }, 180_000);
});
