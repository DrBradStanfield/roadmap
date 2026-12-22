// On refresh, keep the existing grant if the reply omits a usable refresh token.
// If the reply is incomplete (null), keep nothing.
export type TokenReply<Connect extends boolean = boolean> = { access_token: string; expires_in: number }
  & (Connect extends true ? { refresh_token: string } : { refresh_token?: string });

const text = (v: unknown): v is string => typeof v === 'string' && v !== '';

// iPhone reads replies natively, never passing tokens through the engine, and replays this rule's case table.
export function readTokenReply<Connect extends boolean>(json: unknown, connect: Connect): TokenReply<Connect> | null {
  const t = (json ?? {}) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
  if (!text(t.access_token) || typeof t.expires_in !== 'number' || !Number.isFinite(t.expires_in)) return null;
  if (connect && !text(t.refresh_token)) return null;
  const refresh = text(t.refresh_token) ? { refresh_token: t.refresh_token } : {};
  return { access_token: t.access_token, expires_in: t.expires_in, ...refresh } as TokenReply<Connect>;
}
