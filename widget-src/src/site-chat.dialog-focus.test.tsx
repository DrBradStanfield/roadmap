// @vitest-environment jsdom
/**
 * US-15 AC12a on the store-wide chat bubble, through the real `site-chat.tsx` entry, ChatSection
 * and useChatState. Synthetic: nothing is sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { fireEvent, waitFor } from '@testing-library/react';

vi.mock('./lib/sentry', () => ({ initSentry: vi.fn(), Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('./lib/chat-api', () => ({ getChatGate: () => null, listConversations: vi.fn(async () => ({ conversations: [] })), loadConversation: vi.fn(async () => []),
  sendMessage: vi.fn(() => new Promise(() => {})), deleteConversation: vi.fn() }));
vi.mock('./lib/chat-sync', () => ({ postSync: vi.fn(), postInputSync: vi.fn(), subscribeSync: () => () => {}, generateInstanceId: () => 'test' }));
vi.mock('./lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./components/FeedbackForm', () => ({ FeedbackForm: () => null }));

const fab = () => document.querySelector<HTMLButtonElement>('button.chat-fab');
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

async function openBubble() {
  document.body.innerHTML = '<div id="health-chat-root" style="display: none"></div>';
  await act(async () => { await import('./chat-loader'); });
  fab()!.focus();
  await act(async () => { fireEvent.click(fab()!); });
  await waitFor(() => expect(dialog()).not.toBeNull(), { timeout: 20_000 }); // the chat's code loads on the press (US-15 AC98)
}

beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.resetModules(); });
afterEach(() => { document.body.replaceChildren(); });

describe('US-15 AC12a: the store-wide chat bubble', () => {
  it('Open chat moves the focus to the title inside the dialog; Escape closes it and gives the focus to the Open chat button; opened again, Close does too', async () => {
    await openBubble();
    expect(document.activeElement?.tagName).toBe('H3');
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    expect(dialog()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(fab()));
    await act(async () => { fireEvent.click(fab()!); });
    await act(async () => { fireEvent.click(dialog()!.querySelector('button[aria-label="Close chat"]')!); });
    expect(dialog()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(fab()));
  });

  it.each([['a message', 'Synthetic draft'], ['only whitespace', ' \n ']])(
    'keeps the dialog open with %s in the composer, but closes after it is cleared', async (_label, draft) => {
      await openBubble();
      const composer = dialog()!.querySelector('textarea')!;
      composer.focus();
      await act(async () => { fireEvent.change(composer, { target: { value: draft } }); });
      expect(composer.value).toBe(draft);
      await act(async () => { fireEvent.keyDown(composer, { key: 'Escape' }); });
      expect(dialog()).not.toBeNull();
      expect(composer.value).toBe(draft);
      expect(document.activeElement).toBe(composer);

      await act(async () => { fireEvent.change(composer, { target: { value: '' } }); });
      await act(async () => { fireEvent.keyDown(composer, { key: 'Escape' }); });
      expect(dialog()).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(fab()));
    },
  );
});
