// The contract's wire types (contract.ts): the positional values JavaScriptCore hands the engine.
import * as z from '../../packages/health-core/src/zod';

// Wire types. Positional values JavaScriptCore hands the engine.
export const text = z.string();
export const nullableText = z.nullable(z.string());
export const number = z.number();
export const flag = z.boolean();
export const provider = z.enum(['dropbox', 'google-drive']);
// An ArrayBuffer from any context: JavaScriptCore's own, or Node's vm in the tests.
/** An ArrayBuffer from any context (JavaScriptCore's, or Node's vm in the tests). */
export const isArrayBuffer = (v: unknown): v is ArrayBuffer => Object.prototype.toString.call(v) === '[object ArrayBuffer]';
export const nullableBytes = z.nullable(z.custom<ArrayBuffer>(isArrayBuffer).check(z.meta({ wire: 'bytes' })));
// An argument entry.ts declares optional (`unitsJson?`): the app sends it, the engine's own
// callers and tests may leave it out, and the door answers as before without it.
export const maybeText = z.optional(text);
export const maybeFlag = z.optional(flag);
export const callback = z.custom<(text: string) => unknown>((v) => typeof v === 'function').check(z.meta({ wire: 'callback' }));
export const maybeCallback = z.optional(z.custom<(text: string) => string>((v) => typeof v === 'function').check(z.meta({ wire: 'callback' })));
