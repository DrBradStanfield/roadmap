// @vitest-environment jsdom
/**
 * US-15 AC97 with AC77's limit and US-50 AC14: on a brand store's blog post with both chat
 * blocks, the one bundle mounts both, yet each keeps its own words and what it sends. The
 * bubble's root carries `data-surface="brand"`: the bubble shows the brand words and sends the
 * post's handle. The panel's root carries no surface: it shows the doctor words and sends no
 * handle, as when it had a bundle of its own. Real components and transport; a fake server.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { fireEvent, waitFor } from '@testing-library/react';
import type { Root } from 'react-dom/client';
import { HOST_ROOT } from './lib/host-page';

vi.mock('./lib/sentry', () => ({ initSentry: vi.fn(), Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('./lib/server-api', async (real) => ({ ...(await real<object>()), trackProductEvent: vi.fn() }));
vi.mock('./lib/observe-visibility', () => ({ observeVisibility: (_el: Element, on: (v: boolean) => void) => { on(true); return () => {}; } }));
vi.mock('./components/FeedbackForm', () => ({ FeedbackForm: () => null }));
// Each chat the bundle mounts, so a test can unmount it: a page never does, but a test that left its
// chats mounted left them listening, and a sync message a task later reached one after jsdom had gone.
const roots = vi.hoisted(() => [] as Root[]);
vi.mock('react-dom/client', async (real) => {
  const client = await real<typeof import('react-dom/client')>();
  return { ...client, createRoot: (...args: Parameters<typeof client.createRoot>) => { const root = client.createRoot(...args); roots.push(root); return root; } };
});

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(
  JSON.stringify({ success: true, conversationId: 'c1', messageId: 'm1', content: 'hi' }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
));
const chatBodies = () => fetchMock.mock.calls
  .filter(([url, init]) => String(url).endsWith('/api/chat') && init?.method === 'POST')
  .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

const bubbleRoot = () => document.getElementById(HOST_ROOT.siteChat)!;
const panelRoot = () => document.getElementById(HOST_ROOT.chatbotEmbed)!;

/** Types into one chat and sends, as a person does: the box focused, so the other chat's mirrored
 *  text, which yields to a focused box (useChatState), cannot overwrite it. Before, the text went into
 *  an unfocused box, and the panel's own text, or its cleared box after its send, mirrored a task later,
 *  could replace it before the press: the bubble then sent nothing (seen under load in CI). */
async function send(root: HTMLElement, text: string) {
  // Both chats idle: no turn still running anywhere on the page (a running one locks every box).
  await waitFor(() => expect([...document.querySelectorAll('textarea')].some((t) => t.disabled)).toBe(false));
  const box = root.querySelector('textarea')!;
  box.focus();
  fireEvent.change(box, { target: { value: text } });
  const button = root.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
  expect(button.disabled).toBe(false);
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
  await act(async () => { await import('./chat-loader'); });
  await waitFor(() => expect(panelRoot().querySelector('textarea')).not.toBeNull(), { timeout: 20_000 });
  await act(async () => { fireEvent.click(bubbleRoot().querySelector('button.chat-fab')!); });
  await waitFor(() => expect(bubbleRoot().querySelector('[role="dialog"]')).not.toBeNull());
});
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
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

// The CI flake this file had: a chat still mounted when the file ended heard a sync message a task
// later, after jsdom had gone ("document is not defined"). Unmounted, no chat hears one.
// A chat that hears an input message reads document.activeElement first (useChatState's sync handler).
afterAll(async () => {
  const { postSync } = await import('./lib/chat-sync');
  const read = vi.spyOn(document, 'activeElement', 'get');
  postSync({ instanceId: 'another-chat', type: 'input', payload: { text: 'x' }, ts: 1 });
  await new Promise((r) => setTimeout(r, 0)); // after postSync's own 0 ms copy
  expect(read).not.toHaveBeenCalled();
});
