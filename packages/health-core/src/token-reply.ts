/**
 * A provider's OAuth token reply, read as the provider sends it (snake_case). It is used only when
 * whole (US-09 AC1a): a non-empty access token and a finite expiry, and at connect a non-empty
 * refresh token too. A refresh token that is not a non-empty string counts as none, so a refresh
 * keeps the grant it had. Null when incomplete: the caller keeps nothing.
 *
 * The web's Dropbox adapter reads its replies here. The iPhone reads its replies natively, never
 * passing a token through the engine, and replays this rule's case table
 * (token-reply-cases.test.ts, ios/HealthRoadmapTests/TokenReplyTableTests.swift; US-25 AC78).
 */
export type TokenReply<Connect extends boolean = boolean> = { access_token: string; expires_in: number }
  & (Connect extends true ? { refresh_token: string } : { refresh_token?: string });

const text = (v: unknown): v is string => typeof v === 'string' && v !== '';

export function readTokenReply<Connect extends boolean>(json: unknown, connect: Connect): TokenReply<Connect> | null {
  const t = (json ?? {}) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
  if (!text(t.access_token) || typeof t.expires_in !== 'number' || !Number.isFinite(t.expires_in)) return null;
  if (connect && !text(t.refresh_token)) return null;
  const refresh = text(t.refresh_token) ? { refresh_token: t.refresh_token } : {};
  return { access_token: t.access_token, expires_in: t.expires_in, ...refresh } as TokenReply<Connect>;
}
