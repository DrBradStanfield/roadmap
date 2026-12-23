// Shopify's session store holds each shop's offline Admin API token, so Postgres must use TLS.
// The store drops the URL query string. Only PGSSLMODE turns TLS on.
const TLS_MODES = ['require', 'verify-ca', 'verify-full', 'no-verify'];

export function assertSessionDbTls(env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV !== 'production' || TLS_MODES.includes(env.PGSSLMODE ?? '')) return;
  throw new Error(
    `PGSSLMODE must be one of ${TLS_MODES.join(', ')} for the Shopify session store; ` +
      'the store ignores sslmode in SESSION_DATABASE_URL',
  );
}
