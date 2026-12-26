export const SMALL_BODY_CAP = 64 * 1024;

/** Allow for large Shopify orders/paid payloads before the webhook HMAC is checked. */
export const WEBHOOK_BODY_CAP = 5 * 1024 * 1024;

type Source = { body: ReadableStream<Uint8Array> | null } | AsyncIterable<Uint8Array>;

export async function readCappedBytes(source: Source, cap: number): Promise<Buffer> {
  // Node web streams are async-iterable even when the DOM types omit it.
  const chunks = 'body' in source ? (source.body as unknown as AsyncIterable<Uint8Array> | null) : source;
  if (!chunks) return Buffer.alloc(0);
  const read: Uint8Array[] = [];
  let size = 0;
  // Throwing out of the loop cancels a web stream or destroys a Node readable.
  for await (const chunk of chunks) {
    size += chunk.byteLength;
    if (size > cap) throw new Error('body too large');
    read.push(chunk);
  }
  return Buffer.concat(read);
}

export async function readCapped(source: Source, cap: number): Promise<string> {
  return (await readCappedBytes(source, cap)).toString('utf8');
}

export interface BodyTime { idleMs: number; totalMs: number }

// Ends the read when no byte arrives for `idleMs`, or when the body is not whole after `totalMs`.
async function* inTime(body: ReadableStream<Uint8Array>, { idleMs, totalMs }: BodyTime): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  const cancel = () => { reader.cancel().catch(() => {}); };
  let late = false;
  const stop = () => { late = true; cancel(); };
  const idle = setTimeout(stop, idleMs);
  const total = setTimeout(stop, totalMs);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (late) throw new Error('body too slow');
      if (done) return;
      idle.refresh();
      yield value;
    }
  } finally {
    clearTimeout(idle);
    clearTimeout(total);
    cancel();
  }
}

// Never trust a low Content-Length. Chunked bodies may have none.
// A null result means the body did not arrive whole.
export async function readBody(request: Request, cap: number, time?: BodyTime): Promise<Buffer | 'too_large' | null> {
  if (Number(request.headers.get('content-length')) > cap) return 'too_large';
  try {
    return await readCappedBytes(time && request.body ? inTime(request.body, time) : request, cap);
  } catch (error) {
    return error instanceof Error && error.message === 'body too large' ? 'too_large' : null;
  }
}

// A null result means the body exceeded the byte cap or could not be read.
async function cappedBytes(request: Request, cap: number): Promise<Buffer | null> {
  const body = await readBody(request, cap);
  return body === 'too_large' ? null : body;
}

export async function cappedBody(request: Request, cap = SMALL_BODY_CAP): Promise<string | null> {
  return (await cappedBytes(request, cap))?.toString('utf8') ?? null;
}

// Shopify's HMAC covers the original bytes. Pass them untouched to the library.
export async function cappedRequest(request: Request, cap: number): Promise<Request | null> {
  const bytes = await cappedBytes(request, cap);
  if (!bytes) return null;
  return new Request(request.url, { method: request.method, headers: request.headers, body: new Uint8Array(bytes) });
}
