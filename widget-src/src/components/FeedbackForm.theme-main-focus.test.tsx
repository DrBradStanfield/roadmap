// @vitest-environment jsdom
/**
 * US-19 AC3a and AC4 inside a storefront theme whose `<main>` has tabindex -1 (microvitamin.com). Safari (WebKit)
 * does not focus a clicked button: it focuses the nearest focusable ancestor, that `<main>`. So after a click on
 * Send the focus is on `<main>`, not on the page itself, and the thank-you, then "Send feedback", must still take
 * it. jsdom does not do WebKit's move: each test focuses `<main>` where WebKit would. sendFeedback is mocked.
 * Synthetic values.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const sendFeedback = vi.fn();
vi.mock('../lib/server-api', () => ({ sendFeedback: (...args: unknown[]) => sendFeedback(...args) }));

import { FeedbackForm } from './FeedbackForm';

beforeEach(() => {
  sendFeedback.mockReset().mockResolvedValue(true);
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof requestAnimationFrame;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

/** The form inside the theme's `<main tabindex="-1">`, opened from its link, filled, and sent by a click WebKit gives to `<main>`. */
async function sendInsideThemeMain(extra?: React.ReactNode) {
  render(<main tabIndex={-1} className="content-for-layout focus-none">{extra}<FeedbackForm /></main>);
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
  fireEvent.change(screen.getByRole('textbox', { name: /email/i }), { target: { value: 'test@example.com' } });
  fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'Synthetic message' } });
  const main = document.querySelector('main')!;
  main.focus(); // WebKit: the click on Send focuses <main>, not the button
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
  return main;
}

describe('US-19 AC3a/AC4: a focus the theme\'s <main tabindex="-1"> holds counts as left on the page', () => {
  it('AC3a: the thank-you takes the focus from <main>', async () => {
    vi.useFakeTimers();
    await sendInsideThemeMain();
    expect(document.activeElement).toBe(screen.getByText('Thank you for your feedback!', { selector: '.feedback-success' }));
  });

  it('AC4: when the thank-you goes and the focus is on <main>, "Send feedback" takes it', async () => {
    vi.useFakeTimers();
    const main = await sendInsideThemeMain();
    main.focus(); // a click on the thank-you line's surroundings in WebKit
    act(() => { vi.advanceTimersByTime(3000); });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Send feedback' }));
  });

  it('a focus on another control inside <main> stays there, through the thank-you and after it', async () => {
    vi.useFakeTimers();
    let answer!: (ok: boolean) => void;
    sendFeedback.mockReturnValue(new Promise<boolean>((resolve) => { answer = resolve; }));
    await sendInsideThemeMain(<button type="button">Elsewhere</button>);
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    await act(async () => { answer(true); });
    expect(document.activeElement).toBe(elsewhere);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(document.activeElement).toBe(elsewhere);
  });
});
