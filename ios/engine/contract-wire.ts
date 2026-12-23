import * as z from '../../packages/health-core/src/zod';

export const text = z.string();
export const nullableText = z.nullable(z.string());
export const number = z.number();
export const flag = z.boolean();
export const provider = z.enum(['dropbox', 'google-drive']);
// Accepts an ArrayBuffer from any context (JavaScriptCore or Node's vm).
export const isArrayBuffer = (v: unknown): v is ArrayBuffer => Object.prototype.toString.call(v) === '[object ArrayBuffer]';
export const nullableBytes = z.nullable(z.custom<ArrayBuffer>(isArrayBuffer).check(z.meta({ wire: 'bytes' })));
// The app sends unitsJson. Engine callers must still be able to omit it.
export const maybeText = z.optional(text);
export const maybeFlag = z.optional(flag);
export const callback = z.custom<(text: string) => unknown>((v) => typeof v === 'function').check(z.meta({ wire: 'callback' }));
export const maybeCallback = z.optional(z.custom<(text: string) => string>((v) => typeof v === 'function').check(z.meta({ wire: 'callback' })));
