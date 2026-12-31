/** A server that goes silent, on the fake clock. Synthetic, no network. */
import { vi } from 'vitest';

/** No answer at all, or an answer whose body never ends. Both end only when the request is aborted. */
export const SILENT = {
  'no answer': (init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
  'a body that never ends': async (init: RequestInit) => new Response(new ReadableStream({
    start(c) { init.signal!.addEventListener('abort', () => c.error(init.signal!.reason)); },
  }), { headers: { 'content-type': 'application/json' } }),
};

const nativeTimeout = AbortSignal.timeout;

/** Puts `AbortSignal.timeout` on the fake clock, or takes it away as on old Safari. */
export function fakeClock(hasTimeout: boolean): void {
  vi.useFakeTimers();
  const onFakeClock = (ms: number) => {
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException('synthetic deadline', 'TimeoutError')), ms);
    return c.signal;
  };
  AbortSignal.timeout = (hasTimeout ? onFakeClock : undefined) as typeof AbortSignal.timeout;
}
export function realClock(): void {
  AbortSignal.timeout = nativeTimeout;
  vi.useRealTimers();
}

export const SILENT_CASES = (Object.keys(SILENT) as Array<keyof typeof SILENT>).flatMap((kind) => [true, false].map((hasTimeout) => ({ kind, hasTimeout })));
