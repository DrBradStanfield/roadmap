// Never log or report the message, details or hint. Postgres can echo an ID or email.
// More than five digits can be a Shopify customer ID, longer than a SQLSTATE.
export function safeErrorFields(error: unknown): { name?: string; code: string; status?: number } {
  const { name, code, status } = (error ?? {}) as { name?: unknown; code?: unknown; status?: unknown };
  const plain = (v: unknown, shape: RegExp): v is string => typeof v === 'string' && shape.test(v) && !/^\d{6,}$/.test(v);
  return { ...(plain(name, /^\w{1,40}$/) ? { name } : {}), code: plain(code, /^\w{1,32}$/) ? code : 'unknown', ...(typeof status === 'number' ? { status } : {}) };
}
