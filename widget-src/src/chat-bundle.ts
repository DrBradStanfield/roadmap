import { Sentry } from './lib/sentry';

export { siteChat } from './site-chat';
export { mountChatbotEmbed } from './chatbot-embed';

/** Tags only, no health value (a Sentry event also carries the page URL and user agent). */
export function reportLoadRetries(failures: number, by: 'bubble' | 'panel'): void {
  Sentry.captureMessage('Chat code loaded after failed loads', { level: 'warning', tags: { feature: 'chat-load', failures: String(failures), by } });
}

/** Tags only, no health value: the error itself is not sent, as it could quote the chat. */
export function reportStartFailure(by: 'bubble' | 'panel'): void {
  Sentry.captureMessage('Chat could not start', { level: 'error', tags: { feature: 'chat-load', by } });
}
