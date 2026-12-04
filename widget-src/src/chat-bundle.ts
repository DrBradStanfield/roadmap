/**
 * The storefront chat's code (US-15 AC97, AC98): the store-wide bubble's chat and
 * the embedded panel, in one lazy chunk of the chat bundle. chat-loader.ts, the
 * bundle's entry (health-site-chat.js), imports it on the bubble's first press, or
 * at once on a page with the panel's root.
 */
export { siteChat } from './site-chat';
export { mountChatbotEmbed } from './chatbot-embed';
