// @vitest-environment jsdom
/**
 * US-19 AC3a: the failure line is an alert; one status region, empty from the first render, gets the thank-you when
 * a send succeeds; the visible thank-you is a plain line that takes a focus left on the page. jsdom checks roles,
 * text and focus, and Send's grey through the styles.css cascade helper; no screen reader runs. sendFeedback is
 * mocked. Synthetic values.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { cascaded } from '../testing/css-cascade';

const sendFeedback = vi.fn();
vi.mock('../lib/server-api', () => ({ sendFeedback: (...args: unknown[]) => sendFeedback(...args) }));

import { FeedbackForm } from './FeedbackForm';

beforeEach(() => {
  sendFeedback.mockReset();
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof requestAnimationFrame;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const FAILED = 'Failed to send. Please try again.';
const THANKS = 'Thank you for your feedback!';

/** Fills the open form with synthetic values. */
function fill() {
  fireEvent.change(screen.getByRole('textbox', { name: /email/i }), { target: { value: 'test@example.com' } });
  fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'Synthetic message' } });
}

/** Fills the open form and presses Send with the focus on it. */
async function send() {
  fill();
  const button = screen.getByRole('button', { name: 'Send' });
  button.focus();
  await act(async () => { fireEvent.click(button); });
}

/** The one status region, which must already be in the feedback section, live and empty but for a nbsp. */
function emptyRegion(): HTMLElement {
  const region = screen.getByRole('status');
  expect(region.closest('.feedback-section')).not.toBeNull();
  expect([region.textContent?.trim(), region.matches(':empty')]).toEqual(['', false]); // a nbsp: a theme may hide p:empty
  expect(region.getAttribute('aria-live') ?? 'polite').toBe('polite'); // role=status alone is polite; never aria-live="off"
  return region;
}

/** Live regions (status, alert, aria-live) whose text holds the thank-you. */
function liveRegionsWithThanks(): Element[] {
  return [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].filter(el => el.textContent?.includes(THANKS));
}

describe('US-19 AC3a: the outcome of a send has an alert or a status role', () => {
  it('a failed send shows its line as an alert, and leaves the status region empty', async () => {
    sendFeedback.mockResolvedValue(false);
    render(<FeedbackForm initialExpanded />);
    const region = emptyRegion();
    expect(screen.queryByRole('alert')).toBeNull();
    await send();
    expect(screen.getByRole('alert').textContent).toBe(FAILED);
    expect(emptyRegion()).toBe(region); // the same element, and the thank-you is not set on failure
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Send' })); // the focus is not moved
  });

  it('a retry that succeeds replaces the alert and sets the thank-you in the same status region', async () => {
    sendFeedback.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<FeedbackForm initialExpanded />);
    const region = emptyRegion();
    await send();
    expect(screen.getByRole('alert').textContent).toBe(FAILED);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe(THANKS);
  });

  it('the status region is there before the send, and the plain thank-you takes the focus from the page', async () => {
    sendFeedback.mockResolvedValue(true);
    render(<FeedbackForm />);
    const region = emptyRegion(); // the closed form, with its "Send feedback" link
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(emptyRegion()).toBe(region); // opening the form does not remount it
    await send();
    expect(screen.getByRole('status')).toBe(region);
    const thanks = document.activeElement as HTMLElement;
    expect(thanks.className).toBe('feedback-success');
    expect(thanks.textContent).toBe(THANKS);
    expect(thanks.closest('[role], [aria-live], [aria-hidden]')).toBeNull(); // plain, in no live region, and not hidden
    expect(thanks.tabIndex).toBe(-1);
    expect(liveRegionsWithThanks()).toEqual([region]); // one live region holds the text
  });

  it('a person who moved the focus elsewhere while the send ran keeps it there', async () => {
    let answer!: (ok: boolean) => void;
    sendFeedback.mockReturnValue(new Promise<boolean>((resolve) => { answer = resolve; }));
    render(<><button type="button">Elsewhere</button><FeedbackForm initialExpanded /></>);
    const region = emptyRegion();
    await send();
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    await act(async () => { answer(true); });
    expect(liveRegionsWithThanks()).toEqual([region]);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('the thank-you takes the focus without scrolling the page', async () => {
    // A person who presses Send and scrolls away leaves the focus on the page; the thank-you must not pull them back.
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    sendFeedback.mockResolvedValue(true);
    render(<FeedbackForm initialExpanded />);
    await send();
    const thanks = screen.getByText(THANKS, { selector: '.feedback-success' });
    expect(document.activeElement).toBe(thanks);
    const thanksCalls = focus.mock.contexts.flatMap((el, i) => (el === thanks ? [focus.mock.calls[i]] : []));
    expect(thanksCalls).toEqual([[{ preventScroll: true }]]);
  });

  it('while a send runs, Send says it is unavailable but is not disabled, so it keeps the focus through a failed send', async () => {
    // A disabled button cannot hold the focus: Chrome moves it to the page, so a keyboard user was no longer on Send.
    let answer!: (ok: boolean) => void;
    sendFeedback.mockImplementation(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    render(<FeedbackForm initialExpanded />);
    await send();
    const button = screen.getByRole('button', { name: 'Sending...' }) as HTMLButtonElement;
    expect([button.disabled, button.getAttribute('aria-disabled')]).toEqual([false, 'true']);
    expect(document.activeElement).toBe(button);
    await act(async () => { fireEvent.click(button); fireEvent.submit(button.form!); }); // a second press, or Enter in a field
    expect(sendFeedback).toHaveBeenCalledTimes(1);
    await act(async () => { answer(false); });
    expect(screen.getByRole('alert').textContent).toBe(FAILED);
    expect(document.activeElement).toBe(button);
    expect([button.textContent, button.disabled, button.getAttribute('aria-disabled')]).toEqual(['Send', false, 'false']);
    await act(async () => { fireEvent.click(button); }); // the retry, from where the focus is
    expect(sendFeedback).toHaveBeenCalledTimes(2);
  });

  it('Send stays disabled while the email or the message is empty, as before', () => {
    render(<FeedbackForm initialExpanded />);
    const button = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: /email/i }), { target: { value: 'test@example.com' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: ' ' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'Synthetic message' } });
    expect(button.disabled).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: /email/i }), { target: { value: ' ' } });
    expect(button.disabled).toBe(true);
    const email = screen.getByRole('textbox', { name: /email/i }) as HTMLInputElement;
    fireEvent.change(email, { target: { value: '\u00a0' } }); // an email input strips ASCII spaces only: a no-break space stays
    expect([email.value, button.disabled]).toEqual(['\u00a0', true]);
  });

  it('Send is grey as when disabled only while a send runs, also under the mouse (styles.css cascade)', async () => {
    let answer!: (ok: boolean) => void;
    sendFeedback.mockImplementation(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    render(<FeedbackForm initialExpanded />);
    const look = (b: Element) => {
      const mouse = { width: 1280, hover: true, states: [[b, [':hover']]] as Array<[Element, string[]]> };
      return [cascaded(b, 'background', 1280), cascaded(b, 'background', mouse), cascaded(b, 'cursor', mouse)];
    };
    const sendButton = () => screen.getByRole('button', { name: 'Send' });
    const disabled = look(sendButton()); // both fields empty: disabled
    expect(disabled).toEqual(['var(--color-gray-light)', 'var(--color-gray-light)', 'not-allowed']);
    fill(); // filled, before any send: React writes aria-disabled="false", which the grey rule must not match
    const enabled = [sendButton().getAttribute('aria-disabled'), ...look(sendButton())];
    expect(enabled).toEqual(['false', 'var(--color-brand-text)', 'var(--color-brand-text-hover)', 'pointer']);
    await send();
    expect(look(screen.getByRole('button', { name: 'Sending...' }))).toEqual(disabled);
    await act(async () => { answer(false); });
    fireEvent.mouseOut(sendButton()); // jsdom holds :hover on a clicked button until a mouseout
    expect([sendButton().getAttribute('aria-disabled'), ...look(sendButton())]).toEqual(enabled); // the retry
  });

  it('the status region empties when the thank-you closes after 3 s, and stays mounted', async () => {
    vi.useFakeTimers();
    sendFeedback.mockResolvedValue(true);
    render(<FeedbackForm initialExpanded />);
    const region = emptyRegion();
    await send();
    expect(region.textContent).toBe(THANKS);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByRole('button', { name: 'Send feedback' })).toBeTruthy();
    expect(emptyRegion()).toBe(region);
  });
});

describe('US-19 AC4: when the thank-you goes, the focus it held lands on "Send feedback"', () => {
  it('the focus moves from the thank-you to the "Send feedback" button, without scrolling', async () => {
    vi.useFakeTimers();
    sendFeedback.mockResolvedValue(true);
    render(<FeedbackForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await send();
    expect((document.activeElement as HTMLElement).className).toBe('feedback-success');
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    act(() => { vi.advanceTimersByTime(3000); });
    const link = screen.getByRole('button', { name: 'Send feedback' });
    expect(document.activeElement).toBe(link);
    expect(focus.mock.contexts.flatMap((el, i) => (el === link ? [focus.mock.calls[i]] : []))).toEqual([[{ preventScroll: true }]]);
  });

  it('a person who moved the focus elsewhere during the thank-you keeps it there', async () => {
    vi.useFakeTimers();
    sendFeedback.mockResolvedValue(true);
    render(<><button type="button">Elsewhere</button><FeedbackForm /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await send();
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    act(() => { vi.advanceTimersByTime(3000); });
    expect(document.activeElement).toBe(elsewhere);
  });

  it('the first render and Cancel move no focus, as before', () => {
    render(<FeedbackForm />);
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(document.body);
  });
});
