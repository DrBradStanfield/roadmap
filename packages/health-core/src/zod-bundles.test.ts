/**
 * What ships to a browser or the iPhone builds its schemas with zod's mini build (zod.ts), never the
 * classic one (zod-classic.ts, server-only): one stray import of the classic door from a module a
 * bundle reaches adds the whole classic build back, about 27 KB gzip, and no other test notices.
 * Bundles each entry in memory (esbuild, as the engine build does) and lists the zod files it pulls in.
 * The web bundles are built by Vite (widget-src/vite.config.*.ts); a Vite alias or define that sends an
 * import elsewhere is not seen here, and a new shipped entry must be added to ENTRIES.
 */
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Each shipped entry: the tool page, the widgets, the chat (its loader and its chunk), the upload, the engine. */
const ENTRIES = ['widget-src/standalone/app.tsx', 'widget-src/standalone/widgets.tsx', 'widget-src/src/chat-loader.ts',
  'widget-src/src/chat-bundle.ts', 'widget-src/src/upload-entry.ts', 'ios/engine/bundle.ts'];

/** Styles, assets and `?raw` text are no code: left out, so only the module graph is walked. */
const codeOnly: Plugin = {
  name: 'code-only',
  setup(b) {
    b.onResolve({ filter: /\?|\.(css|svg|png|woff2?)$/ }, (args) => ({ path: args.path, external: true }));
  },
};

/** Each zod file the entry's output holds, with the bytes it puts there. */
async function zodInputs(entry: string): Promise<Map<string, number>> {
  const result = await build({
    entryPoints: [join(ROOT, entry)], bundle: true, write: false, metafile: true, format: 'esm', logLevel: 'silent', absWorkingDir: ROOT,
    // The engine's JavaScriptCore is neither a browser nor Node (ios/scripts/build-engine.mjs); the rest run in a browser.
    ...(entry.startsWith('ios/') ? { platform: 'neutral' as const, mainFields: ['module', 'main'] } : { platform: 'browser' as const }),
    alias: { '@roadmap/health-core': join(ROOT, 'packages/health-core/src') }, plugins: [codeOnly],
    define: { __ENGINE_VERSION__: '1' },
  });
  // What the output holds, not every module the graph touched: a file tree-shaken to nothing ships nothing.
  return new Map(Object.values(result.metafile.outputs).flatMap((o) => Object.entries(o.inputs))
    .filter(([path, i]) => path.includes('node_modules/zod/') && i.bytesInOutput > 0).map(([path, i]) => [path, i.bytesInOutput]));
}

describe('bundles carry zod mini only (the classic build stays on the server)', () => {
  it.each(ENTRIES)('%s ships zod mini, English only: no classic build, no other locale, no compiler', async (entry) => {
    const shipped = await zodInputs(entry);
    const zod = [...shipped.keys()];
    expect(zod.length, `${entry} reaches zod at all`).toBeGreaterThan(0);
    expect(zod.filter((path) => path.includes('/v4/classic/') || /node_modules\/zod\/index\.js$/.test(path))).toEqual([]);
    expect(zod.some((path) => path.includes('/v4/mini/'))).toBe(true);
    // English only, and no schema compiler: reaching zod's `core` namespace as a value (`z.core.X`) once kept
    // all 64 locales and core/compile.js (47 KB) in the engine (docs/gotchas.md, 2026-12-05). A bundle may keep
    // a few hundred bytes of re-export glue from locales/index.js and compile.js; a locale's words live in its
    // own file, and the compiler is thousands of bytes.
    expect(zod.filter((path) => /\/v4\/locales\/(?!en\.js$|index\.js$)[^/]+$/.test(path))).toEqual([]);
    expect([...shipped].filter(([path, bytes]) => path.endsWith('/v4/core/compile.js') && bytes > 1_000)).toEqual([]);
  }, 60_000);
});
