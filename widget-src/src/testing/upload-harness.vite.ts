import { resolve } from 'path';
import { defineConfig, type Plugin } from 'vite';
import shopifyDev from '../../vite.config.shopify-dev';

// The harness's synthetic readers must stay out of shipped builds.
const STUB = resolve(__dirname, 'upload-stub.ts');

function standIn(): Plugin {
  return {
    name: 'upload-stand-in',
    enforce: 'pre',
    resolveId: (source, importer) => (source.endsWith('/upload-bundle') && importer && !importer.endsWith('upload-stub.ts') ? STUB : null),
  };
}

export default defineConfig({ ...shopifyDev, plugins: [standIn(), ...(shopifyDev.plugins ?? [])], server: { port: 5175, strictPort: true } });
