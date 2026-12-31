import * as Sentry from '@sentry/react-router';
import { isValidUuid } from './route-helpers.server';
import { MAX_HISTORY_MESSAGES, MAX_HISTORY_TURN_CHARS, cutText } from '../../packages/health-core/src/chat-history';

// Only fixed operation descriptions enter diagnostics. Database errors can echo
// conversation contents even when every identifier passed validation.
export function reportChatError(message: string): void {
  console.error(message);
  Sentry.captureException(new Error(message), { tags: { feature: 'chat' } });
}

export function validConversationId(value: unknown): value is string {
  return typeof value === 'string' && isValidUuid(value.toLowerCase());
}

export type Turn = { role: 'user' | 'assistant'; content: string };

// The widget supplies its own history. The server stores none.
// The Messages API returns 400 if the first turn is an assistant turn.
export function readClientHistory(value: unknown): Turn[] {
  if (!Array.isArray(value)) return [];
  const turns = value.slice(-MAX_HISTORY_MESSAGES).filter((t): t is Turn =>
    !!t && typeof t === 'object' && (t.role === 'user' || t.role === 'assistant')
    && typeof t.content === 'string' && t.content.length > 0)
    .map((t) => ({ role: t.role, content: cutText(t.content, MAX_HISTORY_TURN_CHARS) }));
  return turns.slice(Math.max(0, turns.findIndex((t) => t.role === 'user')));
}

// The iPhone also ends a line at U+0085, U+2028 and U+2029, which JSON leaves as they are.
export const jsonLine = (line: object): string =>
  JSON.stringify(line).replace(/[\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// The status is already sent when `run` fails, so the error goes in the final `done` line.
// A disconnected reader must not stop the turn from finishing and persisting.
export function streamTurn(run: (write: (line: object) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (line: object) => {
        try { controller.enqueue(encoder.encode(jsonLine(line) + '\n')); } catch { }
      };
      void run(write)
        .catch(() => {
          reportChatError('Chat: Action failed');
          write({ type: 'done', success: false, error: 'Failed to process message' });
        })
        .finally(() => { try { controller.close(); } catch { } });
    },
  });
  return new Response(body, { headers: NDJSON_HEADERS });
}

// `no-transform` keeps proxies from buffering the stream to compress it.
export const NDJSON_HEADERS = { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' };
