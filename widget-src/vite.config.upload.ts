import { defineConfig } from 'vite';
import { iifeBuild, release, sharedResolve } from './vite.shared';

// Upload processing bundle — separate IIFE, loaded on demand.
// Contains pdfjs-dist + JSZip + extraction logic. No React.
export default defineConfig({
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    '__SENTRY_RELEASE__': JSON.stringify(release),
  },
  // Shopify build keeps hidden maps (Sentry); the Pages build must not
  // publish a 2.9 MB public map alongside the bundle.
  build: iifeBuild('src/upload-entry.ts', 'HealthUpload', 'health-upload', process.env.PAGES_BUILD ? false : 'hidden'),
  resolve: sharedResolve,
});
