// Never log or report the message, details or hint. Postgres can echo an ID or email.
// More than five digits can be a Shopify customer ID, longer than a SQLSTATE.
// A database reply holds its HTTP status beside the error. It is 0 when no reply came.
export function safeErrorFields(error: unknown, replyStatus?: number): { name?: string; code: string; status?: number } {
  const { name, code, status: own } = (error ?? {}) as { name?: unknown; code?: unknown; status?: unknown };
  const status = replyStatus || own;
  const plain = (v: unknown, shape: RegExp): v is string => typeof v === 'string' && shape.test(v) && !/^\d{6,}$/.test(v);
  return { ...(plain(name, /^\w{1,40}$/) ? { name } : {}), code: plain(code, /^\w{1,32}$/) ? code : 'unknown', ...(typeof status === 'number' ? { status } : {}) };
}

/** For a thrown message: the code, or `unknown 504` when the reply has only a status. */
export function safeErrorWords(error: unknown, replyStatus?: number): string {
  const { code, status } = safeErrorFields(error, replyStatus);
  return code === 'unknown' && status ? `unknown ${status}` : code;
}
