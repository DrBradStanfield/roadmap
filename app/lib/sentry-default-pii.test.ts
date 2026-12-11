/**
 * US-09. README ("Errors go to Sentry"): `sendDefaultPii` is never set. With it on, Sentry attaches
 * the visitor's IP address, cookies and request headers to every event. On the server,
 * instrument-server-transport.test.ts (US-09 AC7) already catches it through the client address in
 * a sent envelope; this pins the option itself, so an env-driven value is caught too.
 * `dataCollection` is pinned as well: in @sentry/core 10.76.2, resolveDataCollectionOptions uses
 * full defaults (user info, cookies, headers, bodies) whenever `options.dataCollection != null`,
 * so any object there, even `{}`, turns on the same collection without the flag.
 * The widget side is pinned in widget-src/src/lib/sentry-default-pii.test.ts.
 * Not caught: a key added only when an env var is present at boot (unset here).
 * Housekeeping (no user-facing behaviour).
 */
import { describe, it, expect, vi } from 'vitest';

const serverInit = vi.hoisted(() => vi.fn());
vi.mock('@sentry/react-router', async (original) => ({ ...(await original<typeof import('@sentry/react-router')>()), init: serverInit }));

describe('Sentry never sends default PII (server)', () => {
  it('instrument.server.mjs sets neither sendDefaultPii nor dataCollection', async () => {
    await import('../../instrument.server.mjs');
    expect(serverInit).toHaveBeenCalledTimes(1);
    expect(serverInit.mock.calls[0][0]).not.toHaveProperty('sendDefaultPii');
    expect(serverInit.mock.calls[0][0]).not.toHaveProperty('dataCollection');
  });
});
