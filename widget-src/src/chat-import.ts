/**
 * The chat's lazy chunk (US-15 AC98), for chat-loader.ts. The first attempt imports it by name,
 * so the build emits it and tracks it. A browser keeps a failed module load failed for that URL,
 * so a later attempt asks for the same built file, beside the entry, under `?retry=<attempt>`
 * (`retryUrl`). The chunk imports the entry by its own URL, so a retried chunk shares the one
 * entry. Its own module so tests can stand in for the network (no build-mode branch here: a
 * build's NODE_ENV must not change what ships).
 */
/** The built chunk's file (chunkFileNames in vite.config.site-chat.ts). */
const CHAT_CHUNK = 'health-site-chat-chat-bundle.js';

export type ChatCode = typeof import('./chat-bundle');

/** The chunk `file` beside the entry at `entryUrl` (any query or hash dropped), under `?retry=n`.
 *  String-built, since Vite would bundle a `new URL(…, import.meta.url)`. */
export function retryUrl(entryUrl: string, file: string, n: number): string {
  return `${entryUrl.replace(/[^/?#]*([?#].*)?$/, '')}${file}?retry=${n}`;
}

export function importChat(attempt: number): Promise<ChatCode> {
  return attempt === 0 ? import('./chat-bundle') : import(/* @vite-ignore */ retryUrl(import.meta.url, CHAT_CHUNK, attempt));
}
