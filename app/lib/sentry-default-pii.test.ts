// @vitest-environment jsdom
/**
 * README ("Errors go to Sentry"): `sendDefaultPii` is never set. With it on, Sentry attaches the
 * visitor's IP address, cookies and request headers to every event. Nothing pinned it: setting it
 * to true in either init passed every Sentry test. This reads the options both inits hand to
 * Sentry.init (the browser widget's initSentry and the server's instrument.server.mjs) and fails
 * if either turns it on. Housekeeping (no user-facing behaviour).
 */
import { describe, it, expect, vi } from 'vitest';

const widgetInit = vi.hoisted(() => vi.fn());
const serverInit = vi.hoisted(() => vi.fn());
vi.mock('@sentry/react', async (original) => ({ ...(await original<typeof import('@sentry/react')>()), init: widgetInit }));
vi.mock('@sentry/react-router', async (original) => ({ ...(await original<typeof import('@sentry/react-router')>()), init: serverInit }));

declare const jsdom: { reconfigure: (o: { url: string }) => void };

describe('Sentry never sends default PII', () => {
  it('the widget (initSentry, live host) does not set sendDefaultPii', async () => {
    jsdom.reconfigure({ url: 'https://drstanfield.com/pages/roadmap' });
    const { initSentry } = await import('../../widget-src/src/lib/sentry');
    initSentry();
    expect(widgetInit).toHaveBeenCalledTimes(1);
    expect(widgetInit.mock.calls[0][0].sendDefaultPii).not.toBe(true);
  });

  it('the server (instrument.server.mjs) does not set sendDefaultPii', async () => {
    await import('../../instrument.server.mjs');
    expect(serverInit).toHaveBeenCalledTimes(1);
    expect(serverInit.mock.calls[0][0].sendDefaultPii).not.toBe(true);
  });
});
