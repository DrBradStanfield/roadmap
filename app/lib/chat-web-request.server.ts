/**
 * The web chat action's request checks and caps (app/routes/api.chat.ts):
 * the body cap and shape, then the message checks and the turn cap. Each
 * answers the route's own refusal, or lets the turn go on.
 */
import { cappedBody } from './capped-body.server';
import { takeWebChatTurn } from './rate-limiter';
import { clientKey } from './ip-key.server';
import { MAX_MESSAGE_LENGTH } from './chat.server';
import { validConversationId } from './chat-turn-io.server';

/** The parsed body, or the refusal to send; runs before auth. */
export async function readChatBody(request: Request, app: boolean): Promise<Response | { body: ReturnType<typeof JSON.parse> }> {
  // 2 MB: 20 prior turns at their longest plus the record context come to
  // well under half of it (US-09 AC25).
  const text = await cappedBody(request, 2 * 1024 * 1024);
  if (text === null) return Response.json({ success: false, error: 'Request too large' }, { status: 413 });
  // A malformed body is client error, not ours: Node's SyntaxError message
  // quotes the offending text, so it must not reach the outer capture.
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Response.json({ success: false, error: 'JSON object required' }, { status: 400 });
  }
  // Omitted/null means a new conversation; an explicitly empty ID is invalid.
  if (app && request.method !== 'POST') return Response.json({ success: false, error: 'POST only' }, { status: 405 });
  if ((body.conversationId != null || request.method === 'DELETE') && !validConversationId(body.conversationId)) {
    return Response.json({ success: false, error: 'Invalid conversationId' }, { status: 400 });
  }
  return { body };
}

/** The message checks, then US-15 AC45's turn cap, in that order; null when the turn may run. */
export function refuseTurn(message: unknown, request: Request, app: boolean): Response | null {
  if (!message || typeof message !== 'string') {
    return Response.json({ success: false, error: 'message required' }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return Response.json({ success: false, error: `Message too long (max ${MAX_MESSAGE_LENGTH} chars)` }, { status: 400 });
  }
  // US-15 AC45: a web turn counts against its IP's day and the machine's,
  // whatever session it carries. The app's turn was counted by its gate.
  if (!app && !takeWebChatTurn(clientKey(request, 'shopify'))) {
    return Response.json({ success: false, error: 'rate_limited' }, { status: 429 });
  }
  return null;
}
