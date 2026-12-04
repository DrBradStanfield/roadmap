// @vitest-environment jsdom
/**
 * US-15 AC97 with AC77's limit and US-50 AC14: on a brand store's blog post with both chat
 * blocks, the one bundle mounts both, yet each keeps its own words and what it sends. The
 * bubble's root carries `data-surface="brand"`: the bubble shows the brand words and sends the
 * post's handle. The panel's root carries no surface: it shows the doctor words and sends no
 * handle, as when it had a bundle of its own. Real components and transport; a fake server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { fireEvent, waitFor } from '@testing-library/react';
import { HOST_ROOT } from './lib/host-page';

vi.mock('./lib/sentry', () => ({ initSentry: vi.fn(), Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('./lib/server-api', async (real) => ({ ...(await real<object>()), trackProductEvent: vi.fn() }));
vi.mock('./lib/observe-visibility', () => ({ observeVisibility: (_el: Element, on: (v: boolean) => void) => { on(true); return () => {}; } }));
vi.mock('./components/FeedbackForm', () => ({ FeedbackForm: () => null }));

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(
  JSON.stringify({ success: true, conversationId: 'c1', messageId: 'm1', content: 'hi' }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
));
const chatBodies = () => fetchMock.mock.calls
  .filter(([url, init]) => String(url).endsWith('/api/chat') && init?.method === 'POST')
  .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

const bubbleRoot = () => document.getElementById(HOST_ROOT.siteChat)!;
const panelRoot = () => document.getElementById(HOST_ROOT.chatbotEmbed)!;

async function send(root: HTMLElement, text: string) {
  fireEvent.change(root.querySelector('textarea')!, { target: { value: text } });
  const button = root.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
  await waitFor(() => expect(button.disabled).toBe(false));
  await act(async () => { fireEvent.click(button); });
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  window.history.pushState({}, '', '/blogs/news/some-post');
  document.body.innerHTML = `<div id="${HOST_ROOT.chatbotEmbed}" data-assistant-name="Synthetic Shop"></div>`
    + `<div id="${HOST_ROOT.siteChat}" data-surface="brand" data-assistant-name="Synthetic Shop" style="display:none"></div>`;
  vi.resetModules();
  await act(async () => { await import('./chat-bundle'); });
  await act(async () => { fireEvent.click(bubbleRoot().querySelector('button.chat-fab')!); });
});
afterEach(() => {
  document.body.replaceChildren();
  window.history.pushState({}, '', '/');
  vi.unstubAllGlobals();
  window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
});

describe('US-15 AC97: the bubble and the panel keep their own surface in one bundle', () => {
  it('the panel shows the doctor words; the bubble the brand words', () => {
    expect(panelRoot().querySelector('.hr-col-title')?.textContent).toBe('Ask about your plan');
    expect(panelRoot().textContent).toContain('Discuss your health');
    expect(bubbleRoot().querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Synthetic Shop chat');
    expect(bubbleRoot().textContent).toContain('Ask Synthetic Shop');
  });

  it('the panel sends no article handle; the bubble sends the post\'s', async () => {
    await send(panelRoot(), 'from the panel');
    await waitFor(() => expect(chatBodies()).toHaveLength(1));
    await send(bubbleRoot(), 'from the bubble');
    await waitFor(() => expect(chatBodies()).toHaveLength(2));
    const [panel, bubble] = chatBodies();
    expect(panel.message).toBe('from the panel');
    expect(panel).not.toHaveProperty('articleHandle');
    expect(bubble.message).toBe('from the bubble');
    expect(bubble.articleHandle).toBe('some-post');
  });
});
