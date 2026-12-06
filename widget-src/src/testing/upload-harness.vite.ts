// Serves the upload modal harness (upload-modal-harness.html) as dev:shopify serves the widget, with
// testing/upload-stub.ts standing in for lib/upload-bundle.ts, so the harness's synthetic readers run. Not shipped.
// From widget-src: `npx vite --config src/testing/upload-harness.vite.ts`, then open /src/testing/upload-modal-harness.html.
import { resolve } from 'path';
import { defineConfig, type Plugin } from 'vite';
import shopifyDev from '../../vite.config.shopify-dev';

const STUB = resolve(__dirname, 'upload-stub.ts');

function standIn(): Plugin {
  return {
    name: 'upload-stand-in',
    enforce: 'pre',
    resolveId: (source, importer) => (source.endsWith('/upload-bundle') && importer && !importer.endsWith('upload-stub.ts') ? STUB : null),
  };
}

export default defineConfig({ ...shopifyDev, plugins: [standIn(), ...(shopifyDev.plugins ?? [])], server: { port: 5175, strictPort: true } });
