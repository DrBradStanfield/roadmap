import { defineConfig } from 'vite';
import { resolve } from 'path';
import { ASSETS_DIR, release, sharedResolve } from './vite.shared';

// Upload processing bundle, loaded on demand. Contains JSZip + extraction logic. No React.
// An ES module with FIXED file names, as health-plan-v2.js: the PDF reader (pdf.js and its
// inlined worker) is the lazy chunk health-upload-pdf-extract.js, which resolves beside the
// bundle's own URL and loads only for a pick with a PDF or a ZIP (US-12 AC33).
export default defineConfig({
  // Relative: a chunk Vite preloads resolves beside this bundle, never from the store's root (US-12 AC33).
  base: './',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    '__SENTRY_RELEASE__': JSON.stringify(release),
  },
  build: {
    outDir: ASSETS_DIR,
    emptyOutDir: false,
    // Shopify build keeps hidden maps (Sentry); the Pages build must not
    // publish a 2.9 MB public map alongside the bundle.
    sourcemap: process.env.PAGES_BUILD ? false : 'hidden',
    rollupOptions: {
      input: resolve(__dirname, 'src/upload-entry.ts'),
      output: {
        format: 'es',
        entryFileNames: 'health-upload.js',
        chunkFileNames: 'health-upload-[name].js',
      },
    },
  },
  resolve: sharedResolve,
});
