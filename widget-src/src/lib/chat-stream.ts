import type { ChatDelta, ChatReply } from './chat-api';

/** Fixed messages that never quote the stream, so safe to report as-is. */
export class ChatStreamError extends Error {
  constructor(readonly failure: 'Chat stream line was not JSON' | 'Chat stream ended without an answer') { super(failure); }
}

// A proxy can rewrite headers. The first nonblank line must start with a "type" field.
// A missing body or unrecognized first line returns null. A stream without `done` throws.
export async function readChatStream(response: Response, onDelta: (delta: ChatDelta) => void): Promise<ChatReply | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let first = true;
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done }) + (done ? '\n' : '');
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      if (first && !/^\{\s*"type"\s*:/.test(line)) {
        await reader.cancel().catch(() => {});
        return null;
      }
      first = false;
      // V8 can quote the offending input in a SyntaxError.
      // Answer or thinking text must never reach Sentry.
      let event;
      try { event = JSON.parse(line); } catch { throw new ChatStreamError('Chat stream line was not JSON'); }
      if (event.type === 'done') {
        await reader.cancel().catch(() => {});
        const { type: _type, ...reply } = event;
        return reply;
      }
      if (event.type === 'thinking' || event.type === 'text' || event.type === 'status') onDelta({ type: event.type, text: String(event.text) });
      if (event.type === 'sources') {
        onDelta({ type: 'sources', titles: Array.isArray(event.titles) ? event.titles.filter((t: unknown) => typeof t === 'string') : [] });
      }
    }
    if (done) throw new ChatStreamError('Chat stream ended without an answer');
  }
}
