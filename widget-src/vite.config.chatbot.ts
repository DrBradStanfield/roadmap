import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { iifeBuild, release, sharedResolve } from './vite.shared';

// Embedded chatbot panel — separate IIFE bundle.
// Mounted as a section block on any storefront page.
export default defineConfig({
  plugins: [react()],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    '__SENTRY_RELEASE__': JSON.stringify(release),
    // A theme-extension block, so it runs only on the Shopify storefronts: a
    // Shopify surface (US-15 AC2a). In this bundle the flag turns on only
    // trackProductEvent, for chat_thinking_opened and chat_panel_shown (US-15 AC77). Pinned by vite-configs.test.ts.
    'import.meta.env.VITE_SHOPIFY_SURFACE': JSON.stringify('true'),
  },
  build: iifeBuild('src/chatbot-embed.tsx', 'HealthChatbotEmbed', 'health-chatbot-embed'),
  resolve: sharedResolve,
});
