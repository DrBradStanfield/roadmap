// JavaScriptCore lacks the web APIs used by the cloud adapters.

// 'sign-in' requires signing in again. 'no-answer' means the token endpoint never answered.
export type TokenCause = 'sign-in' | 'no-answer' | 'other';
const TOKEN_CAUSES: readonly string[] = ['sign-in', 'no-answer', 'other'];

// 'refused' means the allow-list or engine quarantine blocked the request.
// Network codes use NSURLErrorDomain on both platforms.
export type NativeFailure =
  | { kind: 'refused' }
  | { kind: 'no-token'; cause: TokenCause }
  | { kind: 'network'; code: number }
  | { kind: 'unreadable' };

export function readTokenCause(value: unknown): TokenCause | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' && TOKEN_CAUSES.includes(value) ? value as TokenCause : 'other';
}

// Missing reasons yield undefined. A reason sent but not understood is 'unreadable'.
function readNativeFailure(json: unknown): NativeFailure | undefined {
  if (json === undefined || json === null) return undefined;
  const value = parsed(json) as { kind?: unknown; cause?: unknown; code?: unknown } | null | undefined;
  if (value?.kind === 'refused') return { kind: 'refused' };
  if (value?.kind === 'no-token') return { kind: 'no-token', cause: readTokenCause(value.cause) ?? 'other' };
  if (value?.kind === 'network' && typeof value.code === 'number') return { kind: 'network', code: value.code };
  return { kind: 'unreadable' };
}

function parsed(json: unknown): unknown {
  try {
    return typeof json === 'string' ? JSON.parse(json) : undefined;
  } catch {
    return undefined;
  }
}

/** Extends TypeError so fetchOrFail treats native failures like browser network errors. */
export class NativeError extends TypeError {
  constructor(message: string, readonly native: NativeFailure | undefined) {
    super(message);
  }
}

// Headers and the optional failure reason cross as JSON strings.
export interface Natives {
  http(
    method: string, url: string, headers: string, body: ArrayBuffer | null,
    done: (status: number, statusText: string, headers: string, body: ArrayBuffer | null, error: string | null, why?: string | null) => void,
  ): number;
  cancelHttp(id: number): void;
  setTimer(ms: number, run: () => void): number;
  clearTimer(id: number): void;
  utf8Encode(text: string): ArrayBuffer;
  utf8Decode(bytes: ArrayBuffer): string;
}

type BodyPart = string | ArrayBuffer | ArrayBufferView | ShimBlob;

function bufferOf(view: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  // Use isView, not instanceof ArrayBuffer: host buffers can cross realms.
  if (!ArrayBuffer.isView(view)) return view.slice(0);
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
}

let native: Natives;

/** Strip leading BOM: Swift String(decoding:as:) keeps it, breaking JSON parsing. */
function decoded(bytes: ArrayBuffer): string {
  const text = native.utf8Decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

class ShimDOMException extends Error {
  constructor(message = '', name = 'Error') {
    super(message);
    this.name = name;
  }
}

class ShimHeaders {
  private readonly map = new Map<string, string>();
  constructor(init?: ShimHeaders | Record<string, string> | Array<[string, string]>) {
    if (init instanceof ShimHeaders) init.forEach((value, key) => this.set(key, value));
    else if (Array.isArray(init)) for (const [key, value] of init) this.append(key, value);
    else if (init) for (const [key, value] of Object.entries(init)) this.set(key, value);
  }
  get(name: string): string | null {
    return this.map.get(name.toLowerCase()) ?? null;
  }
  set(name: string, value: string): void {
    this.map.set(name.toLowerCase(), String(value));
  }
  append(name: string, value: string): void {
    const had = this.get(name);
    this.set(name, had === null ? value : `${had}, ${value}`);
  }
  has(name: string): boolean {
    return this.map.has(name.toLowerCase());
  }
  delete(name: string): void {
    this.map.delete(name.toLowerCase());
  }
  forEach(each: (value: string, key: string) => void): void {
    this.map.forEach((value, key) => each(value, key));
  }
  entries(): IterableIterator<[string, string]> {
    return this.map.entries();
  }
  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.map.entries();
  }
  toJSON(): Record<string, string> {
    return Object.fromEntries(this.map);
  }
}

class ShimBlob {
  readonly bytes: Uint8Array;
  readonly type: string;
  constructor(parts: BodyPart[] = [], options: { type?: string } = {}) {
    const chunks = parts.map((part) =>
      part instanceof ShimBlob ? part.bytes
        : typeof part === 'string' ? new Uint8Array(native.utf8Encode(part))
          : new Uint8Array(bufferOf(part)));
    this.bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const chunk of chunks) {
      this.bytes.set(chunk, at);
      at += chunk.length;
    }
    this.type = options.type ?? '';
  }
  get size(): number {
    return this.bytes.length;
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    return bufferOf(this.bytes);
  }
  async text(): Promise<string> {
    return decoded(bufferOf(this.bytes));
  }
}

class ShimAbortSignal {
  aborted = false;
  reason: unknown = undefined;
  onabort: (() => void) | null = null;
  private listeners: Array<() => void> = [];

  addEventListener(_type: 'abort', listener: () => void): void {
    this.listeners.push(listener);
  }
  removeEventListener(_type: 'abort', listener: () => void): void {
    this.listeners = this.listeners.filter((l) => l !== listener);
  }
  throwIfAborted(): void {
    if (this.aborted) throw this.reason;
  }
  // Only the controller and the signal factories should call fire.
  fire(reason: unknown): void {
    if (this.aborted) return;
    this.aborted = true;
    this.reason = reason;
    this.onabort?.();
    for (const listener of [...this.listeners]) listener();
  }

  static abort(reason: unknown = new ShimDOMException('This operation was aborted', 'AbortError')): ShimAbortSignal {
    const signal = new ShimAbortSignal();
    signal.fire(reason);
    return signal;
  }
  static timeout(ms: number): ShimAbortSignal {
    const signal = new ShimAbortSignal();
    native.setTimer(ms, () => signal.fire(new ShimDOMException('The operation timed out.', 'TimeoutError')));
    return signal;
  }
  static any(signals: ShimAbortSignal[]): ShimAbortSignal {
    const signal = new ShimAbortSignal();
    for (const each of signals) {
      if (each.aborted) {
        signal.fire(each.reason);
        break;
      }
      each.addEventListener('abort', () => signal.fire(each.reason));
    }
    return signal;
  }
}

class ShimAbortController {
  readonly signal = new ShimAbortSignal();
  abort(reason: unknown = new ShimDOMException('This operation was aborted', 'AbortError')): void {
    this.signal.fire(reason);
  }
}

type ResponseBody = ArrayBuffer | ArrayBufferView | string | ShimBlob | null | undefined;

class ShimResponse {
  readonly status: number;
  readonly statusText: string;
  readonly headers: ShimHeaders;
  private readonly body: ArrayBuffer;

  constructor(body?: ResponseBody, init: { status?: number; statusText?: string; headers?: ShimHeaders | Record<string, string> } = {}) {
    this.status = init.status ?? 200;
    this.statusText = init.statusText ?? '';
    this.headers = new ShimHeaders(init.headers);
    this.body = body == null ? new ArrayBuffer(0) : new ShimBlob([body]).bytes.buffer as ArrayBuffer;
  }
  get ok(): boolean {
    return this.status >= 200 && this.status < 300;
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.body.slice(0);
  }
  async text(): Promise<string> {
    return decoded(this.body.slice(0));
  }
  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }
}

interface FetchInit {
  method?: string;
  headers?: ShimHeaders | Record<string, string>;
  body?: ResponseBody;
  signal?: ShimAbortSignal;
}

const owners = new Map<string, AbortSignal>();
let ownerCount = 0;

/** Ties a token to the session that asks for it: `shimFetch` takes the tag off, sends nothing once `ended`
 *  aborts and stops what is under way. Any other fetch gets the token plain. */
export function sessionToken(token: string, ended: AbortSignal): string {
  if ((globalThis.fetch as unknown) !== shimFetch) return token;
  const tag = String(++ownerCount);
  owners.set(tag, ended);
  ended.addEventListener('abort', () => owners.delete(tag));
  return `${token}#${tag}`;
}

function shimFetch(url: string | { toString(): string }, init: FetchInit = {}): Promise<ShimResponse> {
  const { signal } = init;
  const sent = new ShimHeaders(init.headers);
  const [credential, tag] = (sent.get('authorization') ?? '').split('#');
  const ended = tag === undefined ? undefined : owners.get(tag) as unknown as ShimAbortSignal | undefined;
  if (tag !== undefined) {
    if (!ended || ended.aborted) return Promise.reject(new ShimDOMException('The session has ended.', 'AbortError'));
    if (credential === undefined) throw new Error('Missing authorization segment');
    sent.set('authorization', credential);
  }
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    let settled = false;
    const body = init.body == null ? null : bufferOf(new ShimBlob([init.body]).bytes);
    const headers = JSON.stringify(sent.toJSON());
    const settle = () => {
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      ended?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settle();
      native.cancelHttp(id);
      reject((signal?.aborted ? signal : ended)!.reason);
    };
    const id = native.http((init.method ?? 'GET').toUpperCase(), String(url), headers, body, (status, statusText, answerHeaders, answer, error, why) => {
      if (settled) return;
      settle();
      if (error !== null) reject(new NativeError(error, readNativeFailure(why)));
      else resolve(new ShimResponse(answer, { status, statusText, headers: JSON.parse(answerHeaders) as Record<string, string> }));
    });
    signal?.addEventListener('abort', onAbort);
    ended?.addEventListener('abort', onAbort);
  });
}

class ShimTextEncoder {
  readonly encoding = 'utf-8';
  encode(text = ''): Uint8Array {
    return new Uint8Array(native.utf8Encode(text));
  }
}

class ShimTextDecoder {
  readonly encoding = 'utf-8';
  decode(bytes?: ArrayBuffer | ArrayBufferView): string {
    return bytes == null ? '' : decoded(bufferOf(bytes));
  }
}

export function installShim(target: Record<string, unknown>, natives: Natives): void {
  native = natives;
  const apis: Record<string, unknown> = {
    fetch: shimFetch,
    Response: ShimResponse,
    Headers: ShimHeaders,
    Blob: ShimBlob,
    AbortController: ShimAbortController,
    AbortSignal: ShimAbortSignal,
    DOMException: ShimDOMException,
    TextEncoder: ShimTextEncoder,
    TextDecoder: ShimTextDecoder,
    setTimeout: (run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => native.setTimer(Number(ms) || 0, () => run(...args)),
    clearTimeout: (id: unknown) => {
      if (typeof id === 'number') native.clearTimer(id);
    },
  };
  for (const [name, api] of Object.entries(apis)) {
    if (typeof target[name] === 'undefined') target[name] = api;
  }
}
