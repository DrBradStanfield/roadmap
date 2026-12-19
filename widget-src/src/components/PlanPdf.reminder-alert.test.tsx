// @vitest-environment jsdom
/**
 * US-44 AC3a: the funnel page's reminder box (US-44 AC3, the gate skipped) ties
 * its helper line and its errors to the field, as the PDF email box does since
 * US-18 AC6a. Its error was a plain span nothing pointed at, so a refused
 * address or a failed sign-up was shown but not announced. Synthetic addresses only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { calculateHealthResults } from '@roadmap/health-core/calculations';

const mocks = vi.hoisted(() => ({
  getReportHtml: vi.fn(),
  sendGuestReport: vi.fn(),
  getReportEmailCaptured: vi.fn(),
  markReportEmailCaptured: vi.fn(),
}));
vi.mock('../lib/roadmap-data', () => ({
  getReportHtml: mocks.getReportHtml,
  sendGuestReport: mocks.sendGuestReport,
  getReportEmailCaptured: mocks.getReportEmailCaptured,
  markReportEmailCaptured: mocks.markReportEmailCaptured,
  getShownErase: () => 'erase-1',
}));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: true }));
vi.mock('../lib/assistant-config', () => ({ getSkipEmailGate: () => true }));
vi.mock('./FeedbackForm', () => ({ FeedbackForm: () => null }));
import { PlanHost } from '../testing/plan-host';
import { REMINDER_SIGNUP_DONE, REMINDER_SIGNUP_LABEL } from './PlanPdf';

const HELPER = "Optional. You don't need this to save your PDF.";
const results = calculateHealthResults({ heightCm: 175, sex: 'male' });
const showFunnelPage = () => render(
  <PlanHost results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} showEmailCapture formStage={3}/>,
);
const reminderBox = () => screen.getByRole('textbox', { name: REMINDER_SIGNUP_LABEL });
const description = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
  .map(id => document.getElementById(id)?.textContent ?? `<missing ${id}>`);
const signUp = (address: string) => {
  fireEvent.change(reminderBox(), { target: { value: address } });
  fireEvent.click(screen.getByRole('button', { name: 'Remind me' }));
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getReportEmailCaptured.mockReturnValue(false);
  mocks.sendGuestReport.mockResolvedValue({ success: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('US-44 AC3a: the funnel page\'s reminder box ties its errors to the field', () => {
  it('keeps its visible label as its name and is described by the helper line', () => {
    showFunnelPage();
    const box = reminderBox();
    expect(box.id).toBe('reminderEmail');
    expect(box.getAttribute('aria-label')).toBeNull();
    expect(description(box)).toEqual([HELPER]);
    expect(box.getAttribute('aria-invalid')).toBe('false');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a refused address is announced and read with the box', () => {
    showFunnelPage();
    signUp('not-an-email');
    expect(screen.getByRole('alert').textContent).toBe('Please enter a valid email address');
    expect(screen.getByRole('alert').className).toBe('email-capture-error');
    expect(description(reminderBox())).toEqual([HELPER, 'Please enter a valid email address']);
    expect(reminderBox().getAttribute('aria-invalid')).toBe('true');
    expect(mocks.sendGuestReport).not.toHaveBeenCalled();
  });

  it('a failed sign-up is announced and read with the box', async () => {
    mocks.sendGuestReport.mockResolvedValue({ success: false });
    showFunnelPage();
    signUp('reader@example.com');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Failed to send. Please try again.'));
    expect(description(reminderBox())).toEqual([HELPER, 'Failed to send. Please try again.']);
    expect(reminderBox().getAttribute('aria-invalid')).toBe('true');
  });

  it('the server\'s own refusal words are announced too', async () => {
    mocks.sendGuestReport.mockResolvedValue({ success: false, error: 'Synthetic refusal from the server.' });
    showFunnelPage();
    signUp('reader@example.com');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Synthetic refusal from the server.'));
    expect(description(reminderBox())).toEqual([HELPER, 'Synthetic refusal from the server.']);
  });

  it('typing again clears the error from the box and the page', () => {
    showFunnelPage();
    signUp('not-an-email');
    fireEvent.change(reminderBox(), { target: { value: 'reader@example.com' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(description(reminderBox())).toEqual([HELPER]);
    expect(reminderBox().getAttribute('aria-invalid')).toBe('false');
  });

  it('control: a sign-up that works shows its done line as a status, with no alert', async () => {
    showFunnelPage();
    signUp('reader@example.com');
    expect((await screen.findByText(REMINDER_SIGNUP_DONE)).getAttribute('role')).toBe('status');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.markReportEmailCaptured).toHaveBeenCalledWith('erase-1');
  });
});
