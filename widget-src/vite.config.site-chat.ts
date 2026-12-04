import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { ASSETS_DIR, release, sharedResolve } from './vite.shared';

// The storefront chat bundle (US-15 AC97, AC98) for the site-wide chat bubble
// (chat-embed.liquid; not on the roadmap page, where HealthTool handles chat) and
// the embedded chatbot panel (chatbot-embed.liquid, a section block on any page).
// An ES module, as health-plan-v2.js is: the entry (chat-loader.ts, no React)
// draws the bubble and imports the chat's lazy chunk on its first press. FIXED file
// names (Shopify's asset_url cannot follow content hashes), and base './' so the
// chunk and its preloads resolve beside the entry's CDN URL, never at the store's
// root. One stylesheet for both, loaded by the blocks. Hidden source maps.
export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    '__SENTRY_RELEASE__': JSON.stringify(release),
    // This bundle runs only on the Shopify storefronts (it talks to Brad's
    // server through the app proxy already — that's how chat works), so it is
    // a Shopify surface: without this define trackProductEvent no-ops and
    // chat_opened never fires from the site-wide FAB (US-15 AC2; the 2026-W33
    // product-health report found the event dead here while this surface
    // carried most chat traffic). The embedded panel's chat_thinking_opened and
    // chat_panel_shown need it too (US-15 AC2a, AC77). Pinned by widget-src/vite-configs.test.ts.
    'import.meta.env.VITE_SHOPIFY_SURFACE': JSON.stringify('true'),
  },
  resolve: sharedResolve,
  build: {
    outDir: ASSETS_DIR,
    emptyOutDir: false, // the assets dir holds every bundle
    sourcemap: 'hidden',
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve(__dirname, 'src/chat-loader.ts'),
      output: {
        format: 'es',
        entryFileNames: 'health-site-chat.js',
        chunkFileNames: 'health-site-chat-[name].js',
        assetFileNames: 'health-site-chat.[ext]',
      },
    },
  },
});
