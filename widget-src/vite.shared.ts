import type { BuildOptions, Plugin } from 'vite';
import { resolve } from 'path';
import { execSync } from 'child_process';

// What every widget build shares. Each vite.config.*.ts keeps its own `define`
// flags in full, so a bundle's surface is read in one place (vite-configs.test.ts).

function shortHash(): string {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch {
    return 'dev'; // not a git checkout
  }
}
export const gitHash = shortHash();
/** The release the deploy uploads the source maps under (US-49 AC4). */
export const release = `health-tool-widget@${gitHash}`;

/** The production theme extension's assets: the Shopify bundles build straight into it. */
export const ASSETS_DIR = resolve(__dirname, '../extensions/health-tool-widget/assets');

export const sharedResolve = {
  alias: {
    '@roadmap/health-core': resolve(__dirname, '../packages/health-core/src'),
  },
};

/** One storefront IIFE bundle in the assets dir, `<file>.js` and `<file>.css`. */
export function iifeBuild(entry: string, name: string, file: string): BuildOptions {
  return {
    lib: {
      entry: resolve(__dirname, entry),
      name,
      fileName: () => `${file}.js`,
      formats: ['iife'],
    },
    outDir: ASSETS_DIR,
    emptyOutDir: false,
    rollupOptions: {
      output: {
        assetFileNames: `${file}.[ext]`,
      },
    },
    cssCodeSplit: false,
    sourcemap: 'hidden',
  };
}

/** The storefront names each lazy chunk `health-plan-v2-<name>.js` (chunkFileNames in vite.config.shopify-prod.ts),
 *  and a retry after a failed fetch asks for that name beside the entry (retryUrl; history-import.ts,
 *  upload-import.ts, upload-entry.ts). A build that hashes its chunk names (Pages) writes each lazy chunk's real
 *  file name over that literal, padded with spaces to the same length: no code moves, so the edit returns
 *  `map: null` and the source maps chain unchanged. A lazy chunk whose literal is found nowhere fails the build,
 *  since its retry would ask for a file that does not exist. */
export function lazyChunkNames(): Plugin {
  const written = new Set<string>();
  return {
    name: 'lazy-chunk-names',
    renderStart() { written.clear(); },
    renderChunk(code, _chunk, _options, meta) {
      if (!code.includes('health-plan-v2-')) return null;
      let out = code;
      for (const c of Object.values(meta.chunks)) {
        if (!c.isDynamicEntry) continue;
        const named = `health-plan-v2-${c.name}.js`;
        const file = c.fileName.slice(c.fileName.lastIndexOf('/') + 1);
        if (file.length > named.length) this.error(`${file} is longer than ${named}`);
        const pad = ' '.repeat(named.length - file.length);
        for (const q of ['"', "'"]) {
          const parts = out.split(`${q}${named}${q}`);
          if (parts.length > 1) written.add(c.name);
          out = parts.join(`${q}${file}${q}${pad}`);
        }
      }
      return out === code ? null : { code: out, map: null };
    },
    generateBundle(_options, bundle) {
      for (const c of Object.values(bundle)) {
        if (c.type === 'chunk' && c.isDynamicEntry && !written.has(c.name)) this.error(`no retry names the lazy chunk ${c.fileName} (health-plan-v2-${c.name}.js)`);
      }
    },
  };
}
