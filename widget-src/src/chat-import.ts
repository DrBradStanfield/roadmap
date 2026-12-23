// Keep the first import literal so the build emits the chunk. Browsers can cache failures.
// Change only the chunk URL on retry so the chunk shares the same entry.
import { retryUrl } from './lib/retrying-import';

// Built chunk file (must match chunkFileNames in vite.config.site-chat.ts).
const CHAT_CHUNK = 'health-site-chat-chat-bundle.js';

export type ChatCode = typeof import('./chat-bundle');

// NODE_ENV must never change which chat code ships.
export function importChat(attempt: number): Promise<ChatCode> {
  return attempt === 0 ? import('./chat-bundle') : import(/* @vite-ignore */ retryUrl(import.meta.url, CHAT_CHUNK, attempt));
}
