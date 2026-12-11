// @vitest-environment jsdom
/**
 * US-09. README ("Errors go to Sentry"): `sendDefaultPii` is never set. With it on, Sentry attaches
 * the visitor's IP address, cookies and request headers to every event. Nothing pinned it in the
 * widget: setting it to true in initSentry passed every widget Sentry test.
 * `dataCollection` is pinned as well: in @sentry/core 10.76.2, resolveDataCollectionOptions uses
 * full defaults (user info, cookies, headers, bodies) whenever `options.dataCollection != null`,
 * so any object there, even `{}`, turns on the same collection without the flag.
 * The server side is pinned in app/lib/sentry-default-pii.test.ts.
 * Not caught: a key added only when an env var is present at boot (unset here).
 * Housekeeping (no user-facing behaviour).
 */
import { describe, it, expect, vi } from 'vitest';

const widgetInit = vi.hoisted(() => vi.fn());
vi.mock('@sentry/react', async (original) => ({ ...(await original<typeof import('@sentry/react')>()), init: widgetInit }));

declare const jsdom: { reconfigure: (o: { url: string }) => void };

describe('Sentry never sends default PII (widget)', () => {
  it('initSentry on the live host sets neither sendDefaultPii nor dataCollection', async () => {
    jsdom.reconfigure({ url: 'https://drstanfield.com/pages/roadmap' });
    const { initSentry } = await import('./sentry');
    initSentry();
    expect(widgetInit).toHaveBeenCalledTimes(1);
    expect(widgetInit.mock.calls[0][0]).not.toHaveProperty('sendDefaultPii');
    expect(widgetInit.mock.calls[0][0]).not.toHaveProperty('dataCollection');
  });
});
