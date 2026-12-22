// Send 200 headers as soon as the App Attest counter is spent.
// The phone holds its signing lock until headers arrive.
import * as Sentry from '@sentry/react-router';
import type { KeyStore } from './app-gate.server';
import { labGate, labRead, type AcceptedLab } from './app-routes.server';
import { NDJSON_HEADERS } from './chat-turn-io.server';
import { labReadSlots, type ReadSlots } from './lab-read-slots.server';

const KEEP_ALIVE_MS = 15_000;

export async function appLabRead(request: Request, store?: KeyStore, slots: ReadSlots = labReadSlots): Promise<Response> {
  // Admit reads per machine and key after signature verification, before charging.
  // Return a slot refusal before streaming so the phone can retry on 503.
  const gate = await labGate(request, store, slots);
  return gate instanceof Response ? gate : stream(gate);
}

// The final NDJSON line carries the /lab-import status and body. Blank lines are keep-alives.
function stream(gate: AcceptedLab): Response {
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const write = (line: string) => {
        try { controller.enqueue(encoder.encode(line + '\n')); } catch { /* reader gone */ }
      };
      write(JSON.stringify({ accepted: true }));
      keepAlive = setInterval(() => write(''), KEEP_ALIVE_MS);
      // A disconnected read still holds its pages. Release its slots only when the read ends.
      void (async () => {
        let last;
        try {
          const res = await labRead(gate);
          last = { status: res.status, body: await res.json() };
        } catch (err) {
          Sentry.captureException(err);
          last = { status: 500, body: { success: false, error: 'Failed to process request' } };
        } finally {
          gate.release?.();
        }
        clearInterval(keepAlive);
        write(JSON.stringify(last));
        try { controller.close(); } catch { /* reader gone */ }
      })();
    },
    cancel: () => clearInterval(keepAlive),
  });
  return new Response(body, { headers: NDJSON_HEADERS });
}
