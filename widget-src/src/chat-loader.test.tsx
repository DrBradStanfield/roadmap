// @vitest-environment jsdom
/**
 * US-15 AC98: the store-wide bubble's chat code loads on the first press. The bundle's entry
 * draws the same bubble at once and loads the chat's chunk only when pressed (or at once on a
 * page with the panel's root); the first press opens the chat, once, and counts chat_opened
 * once; presses while it loads add nothing; a failed load leaves a bubble that tries again.
 * Real ChatSection; a fake server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { fireEvent, waitFor } from '@testing-library/react';
import { HOST_ROOT } from './lib/host-page';

// Each load of the chat's chunk, and a load made to fail; registered afresh for each test (beforeEach).
const chunk: { loads: number; attempts: number[]; fail: number; hold: Promise<void> | null; makeThrows: number; openThrows: number } = { loads: 0, attempts: [], fail: 0, hold: null, makeThrows: 0, openThrows: 0 };
vi.mock('./lib/sentry', () => ({ initSentry: vi.fn(), Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('./lib/chat-api', () => ({ getChatGate: () => null, listConversations: vi.fn(async () => ({ conversations: [] })), loadConversation: vi.fn(async () => []),
  sendMessage: vi.fn(() => new Promise(() => {})), deleteConversation: vi.fn() }));
vi.mock('./lib/chat-sync', () => ({ postSync: vi.fn(), postInputSync: vi.fn(), subscribeSync: () => () => {}, generateInstanceId: () => 'test' }));
vi.mock('./lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./components/ChatEmbed', () => ({ ChatEmbed: () => <div className="test-embed" /> }));
// The lift itself has its own checks (real layout only exists in a browser); here, when it is bound.
const lift = vi.hoisted(() => ({ binds: 0 }));
vi.mock('./lib/fab-lift', () => ({ liftFab: () => { lift.binds++; return () => {}; } }));

const fabs = () => document.querySelectorAll<HTMLButtonElement>('button.chat-fab');
const dialogs = () => document.querySelectorAll('[role="dialog"]');
const opened = async () => vi.mocked((await import('./lib/server-api')).trackProductEvent).mock.calls.filter(([name]) => name === 'chat_opened').length;
// The chat's chunk is large; its first transform in a run can take seconds.
const LOAD = { timeout: 20_000 };
const busy = () => fabs()[0]?.getAttribute('aria-busy') ?? null;
/** Holds the chunk's load until the returned function is called. */
function holdLoad(): () => void {
  let release!: () => void;
  chunk.hold = new Promise((r) => { release = r; });
  return release;
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function loadPage(html: string) {
  document.body.innerHTML = html;
  await act(async () => { await import('./chat-loader'); });
}
const BUBBLE = `<div id="${HOST_ROOT.siteChat}" data-fab-label="Need help? Ask here" style="display:none"></div>`;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  lift.binds = 0;
  chunk.loads = 0;
  chunk.fail = 0;
  chunk.hold = null;
  chunk.makeThrows = 0;
  chunk.openThrows = 0;
  chunk.attempts = [];
  vi.resetModules();
  // Read here, so in a test the chunk's load takes only as long as `chunk.hold` says, in whichever test comes first.
  const code = await import('./chat-bundle');
  // The network: each attempt of chat-import, held, failed or with an opening that throws as the test says.
  vi.doMock('./chat-import', () => ({ importChat: async (attempt: number) => {
    chunk.loads++;
    chunk.attempts.push(attempt);
    if (chunk.hold) await chunk.hold; // a slow network: the load lands when the test says
    if (chunk.fail > 0) { chunk.fail--; throw new Error('synthetic chunk load failure'); }
    // Making the chat (chunk.makeThrows) or opening it (chunk.openThrows) made to throw, as a start that fails.
    return { ...code, siteChat: (...args: Parameters<typeof code.siteChat>) => {
      if (chunk.makeThrows > 0) { chunk.makeThrows--; throw new Error('synthetic make failure'); }
      const made = code.siteChat(...args);
      return { open: () => {
        if (chunk.openThrows > 0) { chunk.openThrows--; throw new Error('synthetic open failure'); }
        made.open();
      } };
    } };
  } }));
}, LOAD.timeout);
afterEach(async () => {
  await new Promise((r) => requestAnimationFrame(r)); // a closed chat gives the bubble the focus a frame later
  document.body.replaceChildren();
});

describe('US-15 AC98: the bubble draws at once and loads the chat on its first press', () => {
  it('draws the same bubble, with its name and label, and loads no chat code', async () => {
    await loadPage(BUBBLE);
    expect(fabs()).toHaveLength(1);
    const fab = fabs()[0];
    expect(fab.getAttribute('aria-label')).toBe('Open chat');
    expect(fab.className).toBe('chat-fab no-print');
    expect(fab.querySelector('.chat-fab-icon')?.textContent).toBe('💬');
    expect(fab.querySelector('.chat-fab-label')?.textContent).toBe('Need help? Ask here');
    expect(document.getElementById(HOST_ROOT.siteChat)!.style.display).toBe('');
    await settle();
    expect(chunk.loads).toBe(0);
  });

  it('a product page labels the bubble with the product, as before', async () => {
    await loadPage(`<div id="${HOST_ROOT.siteChat}" data-product-title="Synthetic Tablets" style="display:none"></div>`);
    expect(fabs()[0].querySelector('.chat-fab-label')?.textContent).toBe('Questions about Synthetic Tablets?');
  });

  it('draws no bubble on a page with the full app, as before', async () => {
    await loadPage(`<div id="${HOST_ROOT.tool}"></div>${BUBBLE}`);
    expect(fabs()).toHaveLength(0);
  });

  it('the first press loads the chat once and opens it, counted once; the bubble gives way to the chat', async () => {
    await loadPage(BUBBLE);
    fabs()[0].focus();
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    expect(chunk.loads).toBe(1);
    expect(fabs()).toHaveLength(0);
    expect(await opened()).toBe(1);
    // The dialog takes the focus, as when the bubble's own press opened it (US-15 AC12a).
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
  });

  it('presses while the chat loads open it once', async () => {
    await loadPage(BUBBLE);
    const fab = fabs()[0];
    fireEvent.click(fab);
    fireEvent.click(fab);
    fireEvent.click(fab);
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    await settle();
    expect(chunk.loads).toBe(1);
    expect(dialogs()).toHaveLength(1);
    expect(await opened()).toBe(1);
  });

  it('closing brings the bubble back, and the next press opens the chat at once', async () => {
    await loadPage(BUBBLE);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    await act(async () => { fireEvent.click(document.querySelector('[aria-label="Close chat"]')!); });
    expect(dialogs()).toHaveLength(0);
    expect(fabs()).toHaveLength(1);
    act(() => { fireEvent.click(fabs()[0]); });
    expect(dialogs()).toHaveLength(1);
    expect(chunk.loads).toBe(1);
    expect(await opened()).toBe(2);
  });

  it('a failed load leaves the bubble, and the next press loads and opens the chat', async () => {
    chunk.fail = 1;
    await loadPage(BUBBLE);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(fabs()).toHaveLength(1);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    expect(chunk.loads).toBe(2);
    expect(chunk.attempts).toEqual([0, 1]); // the retry is attempt 1, so it asks under ?retry=1
  });

  it('a page with the panel loads the chat at once, and the bubble then opens without a second load', async () => {
    await loadPage(`<div id="${HOST_ROOT.chatbotEmbed}"></div>${BUBBLE}`);
    await waitFor(() => expect(document.querySelectorAll('.test-embed')).toHaveLength(1), LOAD);
    expect(chunk.loads).toBe(1);
    // The panel moved the page's footer, so the bubble's lift is measured again once the panel is drawn.
    expect(lift.binds).toBe(2);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    expect(chunk.loads).toBe(1);
  });

  it('a press shows busy until the chat opens; the name stays "Open chat"; the bubble back from a close is not busy', async () => {
    const release = holdLoad();
    await loadPage(BUBBLE);
    expect(busy()).toBeNull();
    await act(async () => { fireEvent.click(fabs()[0]); });
    expect(busy()).toBe('true');
    expect(fabs()[0].getAttribute('aria-label')).toBe('Open chat');
    await act(async () => { release(); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    await act(async () => { fireEvent.click(document.querySelector('[aria-label="Close chat"]')!); });
    expect(fabs()).toHaveLength(1);
    expect(busy()).toBeNull();
  });

  it('a failed load clears busy, and the bubble still opens on the next press', async () => {
    chunk.fail = 1;
    await loadPage(BUBBLE);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await settle();
    expect(busy()).toBeNull();
    expect(dialogs()).toHaveLength(0);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
  });

  it.each(['pointerenter', 'focusin', 'touchstart'])('%s on the bubble starts the load without opening; the press then opens with no second load', async (type) => {
    await loadPage(BUBBLE);
    await act(async () => { fireEvent(fabs()[0], new Event(type, { bubbles: true })); });
    await waitFor(() => expect(chunk.loads).toBe(1), LOAD);
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(busy()).toBeNull();
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    expect(chunk.loads).toBe(1);
  });

  it('a press while the intent load is still on its way shows busy and opens when it lands, loading once', async () => {
    const release = holdLoad();
    await loadPage(BUBBLE);
    await act(async () => { fireEvent(fabs()[0], new Event('pointerenter')); });
    await act(async () => { fireEvent.click(fabs()[0]); });
    expect(busy()).toBe('true');
    await act(async () => { release(); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    expect(chunk.loads).toBe(1);
    expect(await opened()).toBe(1);
  });

  it('a person who moves the focus elsewhere during the load gets no chat: busy clears, the bubble stays, the next press opens at once', async () => {
    const release = holdLoad();
    await loadPage(`${BUBBLE}<input id="elsewhere">`);
    fabs()[0].focus();
    await act(async () => { fireEvent.click(fabs()[0]); });
    const elsewhere = document.getElementById('elsewhere') as HTMLInputElement;
    elsewhere.focus();
    await act(async () => { release(); });
    await waitFor(() => expect(chunk.loads).toBe(1), LOAD);
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(busy()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    act(() => { fireEvent.click(fabs()[0]); });
    expect(dialogs()).toHaveLength(1);
    expect(chunk.loads).toBe(1);
  });

  it('Escape on the bubble while it waits cancels the open: busy clears at once, no chat when the load lands', async () => {
    const release = holdLoad();
    await loadPage(BUBBLE);
    fabs()[0].focus();
    await act(async () => { fireEvent.click(fabs()[0]); });
    expect(busy()).toBe('true');
    act(() => { fireEvent.keyDown(fabs()[0], { key: 'Escape' }); });
    expect(busy()).toBeNull();
    await act(async () => { release(); });
    await waitFor(() => expect(chunk.loads).toBe(1), LOAD);
    await settle();
    expect(dialogs()).toHaveLength(0);
    expect(fabs()).toHaveLength(1);
  });

  it.each([['making the chat', 'makeThrows'], ['opening the chat', 'openThrows']] as const)(
    '%s throwing after the code loaded: reported (tags only), the bubble usable and not busy, nothing loaded again; the next press opens', async (_name, key) => {
      chunk[key] = 1;
      const uncaught: unknown[] = [];
      const onError = (e: ErrorEvent) => { uncaught.push(e.error); };
      window.addEventListener('error', onError);
      try {
        await loadPage(BUBBLE);
        await act(async () => { fireEvent.click(fabs()[0]); });
        await waitFor(() => expect(chunk.loads).toBe(1), LOAD);
        await settle();
        expect(dialogs()).toHaveLength(0);
        expect(busy()).toBeNull();
        expect(fabs()).toHaveLength(1);
        const { Sentry } = await import('./lib/sentry');
        expect(vi.mocked(Sentry.captureMessage).mock.calls).toEqual([
          ['Chat could not start', { level: 'error', tags: { feature: 'chat-load', by: 'bubble' } }],
        ]);
        await act(async () => { fireEvent.click(fabs()[0]); });
        await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
        expect(chunk.attempts).toEqual([0]); // the loaded code kept: no ?retry import, no second instance
        expect(uncaught).toEqual([]); // the throw is caught, not left to the page
      } finally {
        window.removeEventListener('error', onError);
      }
    });

  it('a panel whose load failed is drawn by the next load that lands, and that load is reported once, tags only', async () => {
    chunk.fail = 1;
    await loadPage(`<div id="${HOST_ROOT.chatbotEmbed}"></div>${BUBBLE}`);
    await waitFor(() => expect(chunk.loads).toBe(1), LOAD);
    await settle();
    expect(document.querySelectorAll('.test-embed')).toHaveLength(0);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(document.querySelectorAll('.test-embed')).toHaveLength(1), LOAD);
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    const { Sentry } = await import('./lib/sentry');
    expect(vi.mocked(Sentry.captureMessage).mock.calls).toEqual([
      ['Chat code loaded after failed loads', { level: 'warning', tags: { feature: 'chat-load', failures: '1', by: 'bubble' } }],
    ]);
  });

  it('a first load that lands reports nothing', async () => {
    await loadPage(BUBBLE);
    await act(async () => { fireEvent.click(fabs()[0]); });
    await waitFor(() => expect(dialogs()).toHaveLength(1), LOAD);
    const { Sentry } = await import('./lib/sentry');
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });
});

