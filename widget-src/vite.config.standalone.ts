import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { lazyChunkNames, release } from './vite.shared';

// Standalone static build for GitHub Pages / self-host (front door B).
//   index.html → the full Health Roadmap app (Phase 1+), local-first storage
//
// base '/roadmap/' targets https://drbradstanfield.github.io/roadmap/.

const BYOK_CHAT = resolve(__dirname, 'src/lib/byok-chat.ts');
const REAL_CHAT_API = /\/widget-src\/src\/lib\/chat-api\.ts$/;
const BYOK_UPLOAD = resolve(__dirname, 'src/lib/byok-upload.ts');
const REAL_UPLOAD_API = /\/widget-src\/src\/lib\/upload-api\.ts$/;

/** Only AI transports vary: Pages calls the model using the user’s own key. */
function redirectAiToByok(): Plugin {
  return {
    name: 'redirect-ai-to-byok',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      // Same swap for the chat transport: chat-api.ts (Shopify proxy) →
      // byok-chat.ts (direct browser → Anthropic with the user's own key).
      if (REAL_CHAT_API.test(resolved.id) && !importer.includes('/lib/byok-chat')) return BYOK_CHAT;
      // And the upload transport: upload-api.ts (Brad's Fly endpoint) →
      // byok-upload.ts (user's own key). The Shopify v2 build keeps upload-api.
      if (REAL_UPLOAD_API.test(resolved.id) && !importer.includes('/lib/byok-upload')) return BYOK_UPLOAD;
      return null;
    },
  };
}

// Even a discarded product callback can leave the catalogue in a published source map.
// Keep the overlay out of the Pages module graph altogether.
function withoutProducts(): Plugin {
  const stub = '\0pages-without-products';
  return {
    name: 'pages-without-products',
    enforce: 'pre',
    resolveId: source => source === '@roadmap/health-core/us-products' ? stub : null,
    load: id => id === stub ? 'export const productSupplementMenu = () => null; export const productLinkAllowed = () => false; export const eventProduct = () => null;' : null,
  };
}

export default defineConfig(({ command }) => ({
  base: process.env.VITE_BASE ?? '/roadmap/',
  root: resolve(__dirname, 'standalone'),
  // Chunk names stay hashed (Pages caches for ten minutes); a retry asks for the real name (lazyChunkNames).
  plugins: [withoutProducts(), redirectAiToByok(), react(), lazyChunkNames()],
  // Local dev server (`npm run dev:pages`) for rapid iteration with HMR. Port is
  // pinned + strict so the Dropbox OAuth redirect URI stays stable at
  // http://localhost:5173/roadmap/ — register that in the Dropbox app's list.
  server: { port: 5173, strictPort: true },
  define: {
    // 'production' for the static build; 'development' under `vite` serve so
    // React Fast Refresh and dev warnings work while iterating locally.
    'process.env.NODE_ENV': JSON.stringify(command === 'serve' ? 'development' : 'production'),
    '__SENTRY_RELEASE__': JSON.stringify(release),
    // Marks every local-first build: the user's plan lives client-side, so the
    // chat must send it as context rather than expecting it in our DB. The Pages
    // build's BYOK chat ignores it (it reads context locally); only the Shopify
    // v2 server-chat path acts on it. Kept here too so HealthTool's gating is
    // identical across both local-first builds.
    'import.meta.env.VITE_LOCAL_FIRST': JSON.stringify('true'),
  },
  build: {
    outDir: resolve(__dirname, 'dist-pages'),
    emptyOutDir: true,
    sourcemap: true,
    // One stylesheet: the upload window's rules (a lazy chunk, US-12 AC34) stay in it, so no chunk loads its own.
    cssCodeSplit: false,
    // No chunk preloads another: a lazy chunk's one dependency is the entry, already loaded (vite.config.shopify-prod.ts).
    modulePreload: { resolveDependencies: () => [] },
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'standalone/index.html'),
      },
    },
  },
}));
