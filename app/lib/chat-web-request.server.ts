import { readBody } from './capped-body.server';
import { partsWithin } from './json-parts.server';
import { webChatTurnLeft } from './rate-limiter';
import { clientKey } from './ip-key.server';
import { MAX_MESSAGE_LENGTH } from './chat.server';
import { validConversationId } from './chat-turn-io.server';

// The fullest real request has about 2,600 brackets and commas: clients send at most 24 values per measure.
const MAX_PARTS = 20_000;

// Runs before auth.
export async function readChatBody(request: Request, app: boolean): Promise<Response | { body: ReturnType<typeof JSON.parse> }> {
  const sent = await readBody(request, 2 * 1024 * 1024);
  if (!Buffer.isBuffer(sent) || !partsWithin(sent, MAX_PARTS)) return Response.json({ success: false, error: 'Request too large' }, { status: 413 });
  // Node's SyntaxError message quotes the offending text, so it must not reach the outer capture.
  let body;
  try {
    body = JSON.parse(sent.toString('utf8'));
  } catch {
    return Response.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Response.json({ success: false, error: 'JSON object required' }, { status: 400 });
  }
  // Omitted or null means a new conversation.
  if (app && request.method !== 'POST') return Response.json({ success: false, error: 'POST only' }, { status: 405 });
  if ((body.conversationId != null || request.method === 'DELETE') && !validConversationId(body.conversationId)) {
    return Response.json({ success: false, error: 'Invalid conversationId' }, { status: 400 });
  }
  if (typeof body.sessionToken !== 'string') body.sessionToken = null;
  return { body };
}

export const turnLimitReached = () => Response.json({ success: false, error: 'rate_limited' }, { status: 429 });

export function refuseTurn(message: unknown, request: Request, app: boolean): Response | null {
  if (!message || typeof message !== 'string') {
    return Response.json({ success: false, error: 'message required' }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return Response.json({ success: false, error: `Message too long (max ${MAX_MESSAGE_LENGTH} chars)` }, { status: 400 });
  }
  // A web turn counts against its IP's day and the machine's, whatever session it carries.
  // The app's turn was counted by its gate.
  return app || webChatTurnLeft(clientKey(request, 'shopify')) ? null : turnLimitReached();
}
