import type { BuildOptions } from 'vite';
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
export function iifeBuild(entry: string, name: string, file: string, sourcemap: BuildOptions['sourcemap'] = 'hidden'): BuildOptions {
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
    sourcemap,
  };
}
