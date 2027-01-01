// @vitest-environment jsdom
/** US-15 AC84b: History stops waiting for a server that goes silent. The real chat over a synthetic fetch. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { render, cleanup } from '@testing-library/react';
import { fakeClock, realClock, SILENT, SILENT_CASES } from '../testing/silent-server';

const shown = vi.hoisted(() => [] as Array<(v: boolean) => void>);
vi.mock('@sentry/react', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('../lib/build-flags', async (real) => ({ ...await real<object>(), LOCAL_FIRST: false }));
vi.mock('../lib/observe-visibility', () => ({
  observeVisibility: (_el: Element, on: (v: boolean) => void) => { shown.push(on); on(true); return () => {}; },
}));

import { LOAD_TIMEOUT_MS } from '../hooks/chatReads';
import { ChatEmbed } from './ChatEmbed';
import { HISTORY_UNAVAILABLE } from './ChatThreadList';

const list = () => new Response(JSON.stringify({ success: true, conversations: [{ id: 'A', title: 'Thread A' }] }), { headers: { 'content-type': 'application/json' } });
const history = () => document.querySelector('.chat-embed-thread-list')!.textContent;
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

afterEach(() => { cleanup(); realClock(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('US-15 AC84b: a chat list that gets no answer', () => {
  it.each(SILENT_CASES)('$kind, AbortSignal.timeout $hasTimeout: fails at 20 s, and the chat opened again reads it', async ({ kind, hasTimeout }) => {
    fakeClock(hasTimeout);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetched = vi.fn((_url: string, init: RequestInit) => (init.signal ? SILENT[kind](init) : new Promise<Response>(() => {})));
    vi.stubGlobal('fetch', fetched);
    render(<ChatEmbed isLoggedIn />);
    await wait(LOAD_TIMEOUT_MS - 1);
    expect(history()).not.toContain(HISTORY_UNAVAILABLE);
    await wait(1);
    expect(history()).toContain(HISTORY_UNAVAILABLE);
    expect(fetched).toHaveBeenCalledTimes(1);

    fetched.mockImplementation(async () => list());
    await act(async () => { shown.at(-1)!(true); });
    await wait(0);
    expect(history()).toContain('Thread A');
    expect(history()).not.toContain(HISTORY_UNAVAILABLE);
  });

  it('a slow list that lands after 19 s is shown, and stays', async () => {
    fakeClock(true);
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => setTimeout(() => resolve(list()), 19_000))));
    render(<ChatEmbed isLoggedIn />);
    await wait(60_000);
    expect(history()).toContain('Thread A');
    expect(history()).not.toContain(HISTORY_UNAVAILABLE);
  });
});
