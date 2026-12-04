import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { iifeBuild, release, sharedResolve } from './vite.shared';

// The storefront chat bundle (US-15 AC97): one IIFE for the site-wide chat bubble
// (chat-embed.liquid; not on the roadmap page, where HealthTool handles chat) and
// the embedded chatbot panel (chatbot-embed.liquid, a section block on any page).
export default defineConfig({
  plugins: [react()],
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
  build: iifeBuild('src/chat-bundle.ts', 'HealthSiteChat', 'health-site-chat'),
  resolve: sharedResolve,
});
