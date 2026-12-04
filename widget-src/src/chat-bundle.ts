/**
 * The storefront chat bundle (health-site-chat.js), one IIFE for both chat blocks
 * (US-15 AC97): blocks/chat-embed.liquid, the store-wide bubble, and
 * blocks/chatbot-embed.liquid, the embedded panel. Each module mounts its own root
 * when the page has one. A page with both blocks runs this file twice, so each
 * mount claims its root first (claimRoot in lib/host-page.ts).
 */
import './site-chat';
import './chatbot-embed';
