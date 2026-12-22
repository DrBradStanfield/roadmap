// redirect_uri, client_id and state are caller-chosen text.
// Log only the failed check and its predefined detail.
export const MCP_OAUTH_REASONS = [
  'redirect-uri', // Redirect unpublished or outside the allow-list.
  'response-type', // Anything but response_type=code.
  'pkce', // PKCE missing or method other than S256.
  'code-challenge', // Expected 43 to 128 unreserved characters.
  'state-too-long', // Reject state over the cookie budget. Never truncate it.
  'resource', // RFC 8707 resource names another server.
  'unknown-client', // No acceptable client document.
  'rate-limited', // Per-IP authorize limit.
  'no-provider',
  'state-expired', // Sealed state absent, invalid or expired at Connect.
  'provider-unavailable', // The provider named in sealed state is no longer offered.
  'no-cookie', // No usable __Host-mcp-state cookie at callback.
  'nonce-mismatch', // The provider echoed a state other than the nonce we minted.
  'provider-denied', // User declined or the provider returned no code.
  'exchange-failed', // The provider would not trade its code for a refresh token.
  // `/token` returns `invalid_grant` for dead grants so attackers cannot tell which check failed.
  // Never return these internal counter reasons.
  'token-bad-request', // Body not form-encoded or over 64 KB.
  'token-grant-type', // Neither authorization_code nor refresh_token.
  'token-dead-code', // Authorization code missing, expired or tampered with.
  'token-client', // Either grant redeemed by a different client.
  'token-redirect', // Redirect differs from the one the code was minted with.
  'token-pkce', // Verifier does not answer the challenge.
  'token-claim-unavailable', // The shared store could not decide a code or refresh claim.
  'token-replayed', // Code used twice or older refresh received after grace.
  'token-dead-refresh', // Refresh token missing, expired, malformed or on an ended chain.
  'reviewer-credentials',
  'reviewer-rate-limited', // Reviewer limit counts failures only.
  /** Reviewer secrets were unset or rotated after the grant was minted. */
  'reviewer-generation',
  'register-redirect',
] as const;

export type McpOAuthReason = (typeof MCP_OAUTH_REASONS)[number];

/** Closed refusal sub-reasons. Never record a URL, host, client id or other caller-chosen text. */
export const MCP_OAUTH_DETAILS = {
  resource: ['other-host', 'other-path'],
  // Both redirect 'other-path' labels cover any mismatch on a known host.
  // Use 'loopback-other-path' when the registered redirect on that host is loopback.
  'redirect-uri': ['missing', 'unknown-host', 'known-host-other-path', 'loopback-other-path'],
  // 'malformed' means neither a DCR id nor an HTTPS URL. 'dcr-invalid' covers HMAC or metadata.
  // 'cimd-refused-url' means refused before fetching.
  'unknown-client': ['malformed', 'dcr-invalid', 'cimd-refused-url', 'cimd-fetch-failed', 'cimd-invalid', 'cimd-redirect-refused'],
  // 'unseal-failed' includes expired or tampered data.
  'no-cookie': ['missing', 'unseal-failed'],
  'token-dead-code': ['missing', 'unseal-failed'],
  'token-dead-refresh': ['missing', 'unseal-failed', 'ended', 'expired'],
  'token-replayed': ['late-allowed'],
  /** 'gemini-like': a Google relay redirect not matching Gemini's exact shape. */
  'register-redirect': ['gemini-like', 'other'],
} as const satisfies Partial<Record<McpOAuthReason, readonly string[]>>;

export type McpOAuthDetail<R extends keyof typeof MCP_OAUTH_DETAILS = keyof typeof MCP_OAUTH_DETAILS> =
  (typeof MCP_OAUTH_DETAILS)[R][number];
