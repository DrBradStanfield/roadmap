/**
 * One synthetic event through BOTH beforeSend hooks. Lives in widget-src (not
 * health-core) because it imports the browser hook; health-core's tsconfig
 * has rootDir=src and must not reach outside it.
 */
import { describe, it, expect } from 'vitest';
import { scrubBreadcrumb, scrubEvent } from './sentry';
import { FINAL_PASSES } from '@roadmap/health-core/scrub-vocabulary';
import { finalPasses, scrubEventText as browserLastScrub, scrubText } from '@roadmap/health-core/sentry-scrub';
import { scrubEventText as serverLastScrub, scrubServerEvent } from '@roadmap/health-core/sentry-scrub-server';
// @ts-expect-error -- plain .mjs script with no declarations; this parity test
// only needs its runtime exports.
import * as copy from '../../../instrument-scrub.mjs';

// ---------------------------------------------------------------------------
// The two hooks are separate code (the browser drops third-party noise, the
// server drops console breadcrumbs), so behaviour drifted once already: the
// browser reduced breadcrumb URLs to their origin and the server kept the full
// path; the server dropped long strings and the browser kept them. One event
// through both is the guard that neither half loses a step again.

const syntheticEvent = () => ({
  message: 'My LDL is 3.2 mmol/L and cortisol 550',
  exception: {
    values: [{
      type: 'Error',
      value: 'Upload failed for HbA1c 42 mmol/mol',
      stacktrace: { frames: [{ filename: 'app/routes/upload.ts', lineno: 12 }] },
    }],
  },
  extra: {
    accessToken: 'sl.ABC-secret',
    note: 'fasting bloods',
    detail: 'waist 101 cm',
    paste: 'x'.repeat(300),
    status: 200,
  },
  tags: { area: 'chat' },
  breadcrumbs: [{
    category: 'fetch',
    data: {
      method: 'POST',
      url: 'https://content.dropboxapi.com/2/files/download?path=/Apps/roadmap/Brad%20lipids.pdf',
      body: 'health payload',
      // Unlisted by any denylist — the allowlist is what drops it.
      input: { hba1c: 41 },
      status_code: 200,
    },
  }],
  request: { url: 'https://drstanfield.com/apps/health-tool-1/api/chat?token=abc', headers: {} },
});

describe('beforeSend pipeline parity (browser ↔ server)', () => {
  it('scrubs one synthetic event to the same output on both sides', () => {
    const browser = scrubEvent(syntheticEvent() as never) as unknown as Record<string, unknown>;
    const server = copy.scrubServerEvent(syntheticEvent()) as Record<string, unknown>;

    expect(browser).toEqual(server);
    // …and what that output must actually be: no token, no value, no path, no paste.
    expect(browser.extra).toEqual({
      accessToken: '[Filtered]', note: '[Filtered]', detail: 'waist [value]', status: 200,
    });
    expect(browser.message).toBe('My LDL is [value] and cortisol [value]');
    expect((browser.breadcrumbs as Array<{ data: Record<string, unknown> }>)[0].data)
      .toEqual({ method: 'POST', url: 'https://content.dropboxapi.com', status_code: 200 });
    expect((browser.request as { url: string }).url)
      .toBe('https://drstanfield.com/apps/health-tool-1/api/chat');
    // Stack frames are not extra: a filename is never a key, so it survives whole.
    const frames = (browser.exception as { values: Array<{ stacktrace: { frames: Array<{ filename: string }> } }> })
      .values[0].stacktrace.frames;
    expect(frames[0].filename).toBe('app/routes/upload.ts');
  });

  it('US-09 AC7h — keeps the trace context ids whole, and scrubs them in any other shape, on both sides', () => {
    const TRACE_ID = 'e2123456789abcdef0123456789abcde';
    const SPAN_ID = 'e212345678abcdef';
    const withTrace = (trace: Record<string, unknown>) => () => ({
      ...syntheticEvent(), event_id: TRACE_ID, contexts: { trace },
    });
    const kept = withTrace({ trace_id: TRACE_ID, span_id: SPAN_ID, parent_span_id: SPAN_ID });
    const browser = scrubEvent(kept() as never) as unknown as Record<string, unknown>;
    const server = copy.scrubServerEvent(kept()) as Record<string, unknown>;
    expect(browser).toEqual(server);
    expect(browser.event_id).toBe(TRACE_ID);
    expect(browser.contexts).toEqual({ trace: { trace_id: TRACE_ID, span_id: SPAN_ID, parent_span_id: SPAN_ID } });

    const text = withTrace({ trace_id: TRACE_ID.toUpperCase(), span_id: 'e2 45', parent_span_id: `${SPAN_ID}0` });
    const browserText = scrubEvent(text() as never) as unknown as Record<string, unknown>;
    expect(browserText).toEqual(copy.scrubServerEvent(text()));
    expect(browserText.contexts).toEqual({
      trace: { trace_id: 'E2[value]ABCDEF0123456789ABCDE', span_id: 'e2 [value]', parent_span_id: 'e2[value]abcdef0' },
    });
  });

  it('drops a request query naming a clinical document, on both sides', () => {
    const withDownload = () => ({
      ...syntheticEvent(),
      request: {
        url: 'https://content.dropboxapi.com/2/files/download?path=/Apps/roadmap/Jane%20Roe%20lipids.pdf',
        query_string: 'path=/Apps/roadmap/Jane%20Roe%20lipids.pdf',
        headers: {},
      },
    });
    const browser = scrubEvent(withDownload() as never) as unknown as Record<string, unknown>;
    const server = copy.scrubServerEvent(withDownload()) as Record<string, unknown>;
    expect(browser).toEqual(server);
    const request = browser.request as { url: string; query_string?: string };
    expect(request.url).toBe('https://content.dropboxapi.com/2/files/download');
    expect(request.url).not.toContain('?');
    expect(request.query_string).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// US-09 AC75: the trace context's data gets the span-data rule on both sides (a
// key ending in `query` goes; a URL under a key naming `url` or `target`, in
// any case, goes through scrubUrl), and a navigation breadcrumb's `from` and
// `to` go through scrubUrl. A made-up URL with a query and an encoded line
// break in its path comes out of each field exactly as from `request.url`.
describe('US-09 AC75: trace and navigation URL fields use the request URL rule', () => {
  const URL_IN = `https://example.com/r/${encodeURIComponent('page\nnine')}?a=one&b=two`;
  const URL_OUT = 'https://example.com/r/page\nnine';
  const TRACE_KEYS = ['http.url', 'url', 'url.full', 'http.target', 'HTTP.URL', 'url.original'];
  const QUERY_KEYS = ['http.query', 'url.query'];
  const event = () => ({
    contexts: { trace: { op: 'http.server', data: {
      ...Object.fromEntries(TRACE_KEYS.map((key) => [key, URL_IN])),
      ...Object.fromEntries(QUERY_KEYS.map((key) => [key, 'a=one&b=two'])),
    } } },
    breadcrumbs: [{ category: 'navigation', data: { from: URL_IN, to: URL_IN } }],
    request: { url: URL_IN, headers: {} },
  });
  type Sent = { request: { url: string }; contexts: { trace: { data: Record<string, unknown> } }; breadcrumbs: Array<{ data: unknown }> };
  type Hook = (e: Record<string, unknown>) => unknown;
  const hooks: Array<[string, Hook]> = [
    ['browser', (e) => scrubEvent(e as never)],
    ['server', scrubServerEvent],
    ['server copy', copy.scrubServerEvent],
  ];

  it.each(hooks)('%s: the request URL drops its query and keeps the decoded path', (_name, hook) => {
    expect((hook(event()) as Sent).request.url).toBe(URL_OUT);
  });

  it.each(hooks)('%s: each trace URL key comes out as the request URL does', (_name, hook) => {
    const sent = hook(event()) as Sent;
    for (const key of TRACE_KEYS) expect(sent.contexts.trace.data[key], key).toBe(sent.request.url);
  });

  it.each(hooks)('%s: a trace key ending in query is dropped', (_name, hook) => {
    const data = (hook(event()) as Sent).contexts.trace.data;
    for (const key of QUERY_KEYS) expect(data, key).not.toHaveProperty([key]);
  });

  it.each(hooks)('%s: a navigation breadcrumb\'s from and to come out as the request URL does', (_name, hook) => {
    const sent = hook(event()) as Sent;
    expect(sent.breadcrumbs[0].data).toEqual({ from: sent.request.url, to: sent.request.url });
  });

  // A navigation breadcrumb whose data is not a plain object gets the text pass
  // alone, as a breadcrumb of any other category does.
  const TEXT = 'page for jo@example.com, item 12';
  it.each(hooks)('%s: navigation data that is a string or an array gets the text pass only', (_name, hook) => {
    for (const data of [TEXT, [TEXT, 'item 7']]) {
      const crumbs = (category: string) => ({ breadcrumbs: [{ category, data }] });
      const sent = (hook(crumbs('navigation')) as Sent).breadcrumbs[0].data;
      expect(sent).toEqual((hook(crumbs('custom')) as Sent).breadcrumbs[0].data);
      expect(JSON.stringify(sent)).toContain('page for [email], item 12');
    }
  });

  // Trace and span data that is not a plain object gets the text pass alone, as
  // the same value in any other context does.
  type Ctx = { contexts: Record<string, { data: unknown }> };
  it.each(hooks)('%s: trace data that is a string or an array gets the text pass only', (_name, hook) => {
    for (const op of ['http.server', 'http.client']) {
      for (const data of [TEXT, [TEXT, 'item 7']]) {
        const sent = (hook({ contexts: { trace: { op, data }, other: { data } } }) as Ctx).contexts;
        expect(sent.trace.data, op).toEqual(sent.other.data);
        expect(JSON.stringify(sent.trace.data), op).toContain('page for [email], item 12');
      }
    }
  });

  it.each(hooks.slice(1))('%s: child span data that is a string or an array gets the text pass only', (_name, hook) => {
    expect((hook({ spans: [{ op: 'db', data: TEXT }] }) as { spans: Array<{ data: unknown }> }).spans[0].data)
      .toBe('page for [email], item 12');
    expect((hook({ spans: [{ op: 'db', data: [TEXT, 'item 7'] }] }) as { spans: Array<{ data: unknown }> }).spans[0].data)
      .toEqual(['page for [email], item 12', 'item 7']);
  });
});

// ---------------------------------------------------------------------------
// US-09 AC7m: the passes a field's last scrub adds never send more than the hooks
// without them, judged on the event each hook sends (after its drop of `extra`
// strings over 200 characters). Test-only seam: `finalPasses` reads FINAL_PASSES
// when it runs, so emptying the list for one call makes it return what it was
// given, and each hook is then the hook without the passes; it is restored after.
describe('US-09 AC7m: the final passes, end to end through both hooks', () => {
  const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const events = (count: number, seed: number) => {
    const rnd = seeded(seed);
    const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
    const names = ['LDL', 'BP', 'blood pressure', 'T4', 'ferritin', 'height', 'HbA1c', 'IGF 1', 'ft4', '25(oh)d'];
    const numbers = [() => String(int(1, 999)), () => `${int(0, 20)}.${int(0, 9)}`, () => String(int(10_000_000, 99_999_999)),
      () => `${int(90, 200)}${pick([' / ', '/ ', ' over '])}${int(40, 120)}`, () => `${int(4, 7)}${pick(["'", ' ft ', 'ft'])}${int(0, 11)}`];
    const seps = [' ', ': ', ' was ', '\n', '\r\n', ' \n ', '\t', ' - ', ', ', ' / ', ' over ', '%', '-'];
    const origins = ['https://example.com', 'http://127.0.0.1:3000', 'https://bp.example.org', 'https://ft4.example.net'];
    const text = () => {
      let out = '';
      for (let i = int(2, 6); i > 0; i -= 1) out += (out ? pick(seps) : '') + (rnd() < 0.45 ? pick(names) : pick(numbers)());
      return out;
    };
    // 190 to 212 characters once scrubText has run, with numbers no rule reads at the end.
    const long = () => {
      const head = `${text()}; seen ${int(1, 99)} times since build ${int(100, 999)}; `;
      return head + 'x'.repeat(Math.max(0, int(190, 212) - scrubText(head).length));
    };
    const url = () => `${pick(origins)}/p/${encodeURIComponent(text())}`;
    return Array.from({ length: count }, () => JSON.stringify({
      message: text(),
      exception: { values: [{ type: 'Error', value: text() }] },
      breadcrumbs: [{ category: 'custom', message: text(), data: { info: text(), list: [text(), long()] } },
        { category: 'navigation', data: { from: url(), to: url() } }],
      extra: { info: long(), detail: text(), items: [long(), text()], deep: { a: { b: [long(), { c: text() }] } }, count: int(1, 9) },
      contexts: { trace: { op: 'http.server', data: { 'http.url': url(), 'url.full': url(), note: text() } } },
      spans: [{ op: 'db', data: { statement: text() } }],
      tags: { area: 'chat', step: text() },
      request: { url: url(), headers: {} },
    }));
  };
  /** Every leaf of a sent event by its key path. */
  const leaves = (value: unknown, path = '$', out = new Map<string, unknown>()) => {
    if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) leaves(child, `${path}.${key}`, out);
    } else out.set(path, value);
    return out;
  };
  const digitsIn = (value: unknown) => String(value).replace(/\D/g, '');
  const within = (shown: string, hidden: string) => { let i = 0; for (const c of hidden) if (c === shown[i]) i += 1; return i === shown.length; };
  const withoutPasses = <T,>(passes: unknown[], run: () => T): T => {
    const saved = passes.splice(0);
    try { return run(); } finally { passes.push(...saved); }
  };
  type Hook = (event: Record<string, unknown>) => unknown;
  const hooks: Array<[string, Hook, unknown[]]> = [
    // The browser's beforeBreadcrumb runs as each breadcrumb is recorded, before beforeSend.
    ['browser', (event) => scrubEvent({ ...event, breadcrumbs: (event.breadcrumbs as never[]).map((crumb) => scrubBreadcrumb(crumb)) } as never),
      FINAL_PASSES as unknown as unknown[]],
    ['server', scrubServerEvent, FINAL_PASSES as unknown as unknown[]],
    ['server copy', copy.scrubServerEvent, copy.TEST_ONLY_FINAL_PASSES],
  ];

  it('no hook sends a digit, or keeps a key, that it would not without the passes', () => {
    let changed = 0;
    let atTheDrop = 0;
    for (const json of events(400, 20261212)) {
      const info = scrubText((JSON.parse(json) as { extra: { info: string } }).extra.info);
      if (info.length > 200 && finalPasses(info) !== info) atTheDrop += 1;
      for (const [name, hook, passes] of hooks) {
        const base = leaves(withoutPasses(passes, () => hook(JSON.parse(json))));
        const full = leaves(hook(JSON.parse(json)));
        for (const [path, value] of full) {
          expect(base.has(path), `${name} keeps ${path}, which it drops without the passes: ${json}`).toBe(true);
          expect(within(digitsIn(value), digitsIn(base.get(path))), `${name} ${path}: ${JSON.stringify(value)} vs ${JSON.stringify(base.get(path))}`).toBe(true);
          if (value !== base.get(path)) changed += 1;
        }
      }
    }
    // The passes change what is sent, and enough `extra` strings sit just over the drop with
    // a pass changing them that a pass shortening text would show.
    expect(changed).toBeGreaterThan(1000);
    expect(atTheDrop).toBeGreaterThan(20);
  });

  // Every field the last scrub wraps, through each hook and each copy of scrubEventText
  // (the hooks delete request.query_string first; only the server scrubs child spans).
  it('every wrapped field gets the passes: no digit of a name, line break, value or a pair is sent', () => {
    const url = (p: string) => `https://example.com/r/${p}`;
    // A URL carries a line break percent-encoded (URL parsing drops a raw one). Each hook
    // gets it encoded in the URL fields it reads as URLs: the request URL, the navigation
    // breadcrumbs and the trace URL (US-09 AC75).
    const encoded = (p: string) => url(encodeURIComponent(p));
    expect(encoded('LDL\n3.2')).toContain('%0A');
    type Urls = Partial<Record<'request' | 'navigation' | 'trace', (p: string) => string>>;
    const event = (p: string, urls: Urls = {}): Record<string, unknown> => ({
      message: p, logentry: { message: p, params: [p] }, exception: { values: [{ type: 'Error', value: p }] },
      extra: { info: p, list: [p] }, tags: { step: p },
      contexts: { trace: { op: 'http.server', data: { 'http.url': (urls.trace ?? url)(p), info: p } }, app: { info: p } },
      breadcrumbs: [{ category: 'custom', message: p, data: { info: p } },
        { category: 'navigation', data: { from: (urls.navigation ?? url)(p), to: (urls.navigation ?? url)(p) } }],
      request: { url: (urls.request ?? url)(p), query_string: `q=${p}` },
    });
    const urls: Urls = { request: encoded, navigation: encoded, trace: encoded };
    const lastScrubs = [browserLastScrub, serverLastScrub, copy.scrubEventText as typeof serverLastScrub];
    for (const p of ['LDL\n3.2', 'BP 140 / 90', '7.4 \nLDL', 'LDL [mmol/L]\n3.2']) {
      const sent = [...hooks.map(([name, hook]) => hook(name === 'browser' ? event(p, urls) : { ...event(p, urls), spans: [{ op: 'db', data: { info: p } }] })),
        ...lastScrubs.map((scrub) => { const e = event(p); scrub(e as never); return e; })];
      for (const e of sent) expect(JSON.stringify(e), JSON.stringify(p)).not.toMatch(/\d/);
    }
  });
});
