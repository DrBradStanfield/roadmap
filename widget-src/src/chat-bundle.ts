/**
 * The storefront chat's code (US-15 AC97, AC98): the store-wide bubble's chat and
 * the embedded panel, in one lazy chunk of the chat bundle. chat-loader.ts, the
 * bundle's entry (health-site-chat.js), imports it on the bubble's intent or press,
 * or at once on a page with the panel's root.
 */
import { Sentry } from './lib/sentry';

export { siteChat } from './site-chat';
export { mountChatbotEmbed } from './chatbot-embed';

/** The entry has no Sentry (it starts with this chunk, in site-chat.tsx), so a load that landed
 *  after failed ones is reported from here, once: tags only, no URL or user data. A visitor whose
 *  load never lands is not reported (US-15 AC98). */
export function reportLoadRetries(failures: number, by: 'bubble' | 'panel'): void {
  Sentry.captureMessage('Chat code loaded after failed loads', { level: 'warning', tags: { feature: 'chat-load', failures: String(failures), by } });
}
