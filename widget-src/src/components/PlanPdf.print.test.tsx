// @vitest-environment jsdom
/**
 * Save as PDF's print state as the screen shows it (US-18 AC6, US-09 AC19): idle,
 * preparing, a refused window, an opened window, and the capture's send after a
 * refused window (leads P8, P10). Pinned on main before the four flags became one state.
 * The note names Save as PDF, so it shows only beside that button (lead P10, Brad 2026-11-26).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { calculateHealthResults } from '@roadmap/health-core/calculations';

const mocks = vi.hoisted(() => ({
  getReportHtml: vi.fn(),
  sendGuestReport: vi.fn(),
  getReportEmailCaptured: vi.fn(),
  markReportEmailCaptured: vi.fn(),
  trackProductEvent: vi.fn(),
  skip: { value: true },
}));
vi.mock('../lib/roadmap-data', () => ({
  getReportHtml: mocks.getReportHtml,
  sendGuestReport: mocks.sendGuestReport,
  getReportEmailCaptured: mocks.getReportEmailCaptured,
  markReportEmailCaptured: mocks.markReportEmailCaptured,
  getShownErase: () => 'erase-1',
}));
vi.mock('../lib/server-api', () => ({ trackProductEvent: mocks.trackProductEvent }));
vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: true }));
vi.mock('../lib/assistant-config', () => ({ getSkipEmailGate: () => mocks.skip.value }));
vi.mock('./FeedbackForm', () => ({ FeedbackForm: () => null }));
import { PlanHost } from '../testing/plan-host';
import { GUEST_CAPTURE_BUTTON_LABEL, PDF_WINDOW_BLOCKED } from './PlanPdf';

const results = calculateHealthResults({ heightCm: 175, sex: 'male' });
const syncControl = ({ hasData, attention }: { hasData: boolean; attention: boolean }) =>
  hasData ? <span data-testid="sync">{String(attention)}</span> : null;
const showPlan = () => render(
  <PlanHost results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} showEmailCapture formStage={3} syncControl={syncControl}/>,
);
type View = ReturnType<typeof showPlan>;
const pulse = (view: View) => view.getByTestId('sync').textContent;
const saveButton = (view: View) => view.container.querySelector('.report-actions button') as HTMLButtonElement;
const note = (view: View) => view.container.querySelectorAll('.hr-pdf-blocked');
const report = (view: View) => view.container.querySelector('.hr-report');
const openWindow = () => vi.mocked(window.open).mockImplementation(() => ({ document: { write: vi.fn(), close: vi.fn() }, print: vi.fn() }) as unknown as Window);
const refuseWindow = () => vi.mocked(window.open).mockImplementation(() => null);

/** getReportHtml held open; it records whether the hidden report was drawn when it copied. */
function heldReport() {
  let finish: () => void = () => {};
  const drawnAtCopy: boolean[] = [];
  mocks.getReportHtml.mockImplementation(() => {
    drawnAtCopy.push(!!document.querySelector('.hr-report'));
    return new Promise((r) => { finish = () => r({ success: true, html: '<p>Local report</p>' }); });
  });
  return { finish: () => finish(), drawnAtCopy };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.skip.value = true;
  mocks.getReportEmailCaptured.mockReturnValue(false);
  mocks.getReportHtml.mockResolvedValue({ success: true, html: '<p>Local report</p>' });
  mocks.sendGuestReport.mockResolvedValue({ success: true });
  vi.spyOn(window, 'open');
  openWindow();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each(['PDF', 'reminder'])('US-18 AC9: the %s address stays focusable and read-only until a failed send lets me edit it', async (box) => {
  mocks.skip.value = box === 'reminder';
  let fail!: () => void;
  mocks.sendGuestReport.mockImplementationOnce(() => new Promise((resolve) => {
    fail = () => resolve({ success: false, error: 'Please retry' });
  }));
  const view = showPlan();
  const input = view.container.querySelector<HTMLInputElement>('input[type="email"]')!;
  fireEvent.change(input, { target: { value: 'reader@example.com' } });
  input.focus();
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(mocks.sendGuestReport).toHaveBeenCalledWith(input.value));
  expect(document.activeElement).toBe(input);
  expect(input.disabled).toBe(false);
  expect(input.readOnly).toBe(true);
  fail();
  await view.findByText('Please retry');
  expect(input.readOnly).toBe(false);
});

describe('US-18 AC6: what Save as PDF shows in each print state', () => {
  it('idle: Save as PDF, enabled, an empty note, no hidden report, no pulse', () => {
    const view = showPlan();
    expect(saveButton(view).textContent).toBe('Save as PDF');
    expect(saveButton(view).disabled).toBe(false);
    expect([...note(view)].map((n) => n.textContent)).toEqual(['']);
    expect(report(view)).toBeNull();
    expect(pulse(view)).toBe('false');
  });

  it('preparing: Loading..., disabled, the report drawn while copied and gone after; a second press does nothing', async () => {
    const held = heldReport();
    const view = showPlan();
    fireEvent.click(saveButton(view));
    expect(held.drawnAtCopy).toEqual([true]);
    expect(saveButton(view).textContent).toBe('Loading...');
    expect(saveButton(view).disabled).toBe(true);
    expect(report(view)).toBeNull();
    fireEvent.click(saveButton(view));
    expect(mocks.getReportHtml).toHaveBeenCalledOnce();
    held.finish();
    await waitFor(() => expect(saveButton(view).textContent).toBe('Save as PDF'));
    expect(window.open).toHaveBeenCalledOnce();
  });

  it('a refused window: the note beside the button, the button back, no pulse', async () => {
    refuseWindow();
    const view = showPlan();
    fireEvent.click(saveButton(view));
    await waitFor(() => expect(note(view)[0].textContent).toBe(PDF_WINDOW_BLOCKED));
    expect(saveButton(view).textContent).toBe('Save as PDF');
    expect(saveButton(view).disabled).toBe(false);
    expect(pulse(view)).toBe('false');
    expect(mocks.trackProductEvent).toHaveBeenCalledWith('pdf_window_blocked');
  });

  it('opened: no note, the button back, and the pulse stays on after a later refusal', async () => {
    const view = showPlan();
    fireEvent.click(saveButton(view));
    await waitFor(() => expect(pulse(view)).toBe('true'));
    expect(note(view)[0].textContent).toBe('');
    expect(saveButton(view).textContent).toBe('Save as PDF');
    refuseWindow();
    fireEvent.click(saveButton(view));
    await waitFor(() => expect(note(view)[0].textContent).toBe(PDF_WINDOW_BLOCKED));
    expect(pulse(view)).toBe('true');
  });
});

describe('US-18 AC6 (leads P8, P10): the capture\'s send after a refused window', () => {
  beforeEach(() => { mocks.skip.value = false; });

  it('while the send runs, the box says Sending... and no note; once captured, the note shows beside Save as PDF', async () => {
    refuseWindow();
    let settle: (r: { success: boolean }) => void = () => {};
    mocks.sendGuestReport.mockImplementation(() => new Promise((r) => { settle = r; }));
    const view = showPlan();
    const input = view.container.querySelector('#guestEmail')!;
    fireEvent.change(input, { target: { value: 'reader@example.com' } });
    fireEvent.click(view.getByRole('button', { name: GUEST_CAPTURE_BUTTON_LABEL }));
    await waitFor(() => expect(mocks.sendGuestReport).toHaveBeenCalledOnce());
    const box = input.closest('.email-capture')!;
    expect(box.querySelector('button')!.textContent).toBe('Sending...');
    expect(saveButton(view)).toBeNull(); // Save as PDF is not on screen, so the note naming it says nothing (P10)
    const region = note(view);
    expect([...region].map((n) => n.textContent)).toEqual(['']); // mounted, empty: filling it is announced
    expect(region[0].getAttribute('role')).toBe('status');
    settle({ success: true });
    await waitFor(() => expect(view.container.querySelector('#guestEmail')).toBeNull());
    expect(saveButton(view).textContent).toBe('Save as PDF');
    expect([...note(view)].map((n) => n.textContent)).toEqual([PDF_WINDOW_BLOCKED]);
    expect(note(view)[0]).toBe(region[0]); // the same region, never remounted
  });

  it('US-09 AC19: an erase clears the address and the failed send message', async () => {
    mocks.sendGuestReport.mockResolvedValueOnce({ success: false, error: 'Please retry' });
    const view = showPlan();
    const input = view.container.querySelector('#guestEmail')!;
    fireEvent.change(input, { target: { value: 'reader@example.com' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await view.findByText('Please retry');
    view.rerender(<PlanHost results={results} isValid showEmailCapture formStage={3} shownErase="new"/>);
    expect(view.container.querySelector<HTMLInputElement>('#guestEmail')!.value).toBe('');
    expect(view.queryByText('Please retry')).toBeNull();
  });

  it('US-18 AC7: Enter during a send opens no second window and shows no note', async () => {
    let settle: (r: { success: boolean }) => void = () => {};
    mocks.sendGuestReport.mockImplementation(() => new Promise((r) => { settle = r; }));
    const view = showPlan();
    const input = view.container.querySelector('#guestEmail')!;
    fireEvent.change(input, { target: { value: 'reader@example.com' } });
    fireEvent.click(view.getByRole('button', { name: GUEST_CAPTURE_BUTTON_LABEL }));
    await waitFor(() => expect(mocks.sendGuestReport).toHaveBeenCalledOnce());
    const box = input.closest('.email-capture')!;
    expect(box.querySelector('button')!.textContent).toBe('Sending...');
    expect([...note(view)].map((n) => n.textContent)).toEqual(['']);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(window.open).toHaveBeenCalledOnce();
    settle({ success: true });
    await waitFor(() => expect(view.container.querySelector('#guestEmail')).toBeNull());
    expect(mocks.sendGuestReport).toHaveBeenCalledOnce();
  });
});

// Review R1 on PR 1740: a throw in the window (a restricted window's document.write) must
// still end the try, so the next press runs at either button. Only the standalone Save as PDF
// still propagates the rejection to the click.
describe('US-18 AC6: a throw while printing ends the try', () => {
  let caught: unknown[];
  let restore: () => void;
  beforeEach(() => {
    caught = [];
    const before = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const mine = (e: unknown) => { caught.push(e); };
    process.on('unhandledRejection', mine);
    restore = () => { process.off('unhandledRejection', mine); for (const l of before) process.on('unhandledRejection', l); };
  });
  afterEach(() => restore());
  const throwingWindow = () => vi.mocked(window.open).mockImplementation(() => ({
    document: { write: () => { throw new Error('restricted window'); }, close: vi.fn() }, print: vi.fn(),
  }) as unknown as Window);

  it('Save as PDF: the button comes back with the note, and the next press opens the window', async () => {
    throwingWindow();
    const view = showPlan();
    fireEvent.click(saveButton(view));
    await waitFor(() => expect(caught).toHaveLength(1));
    expect(saveButton(view).textContent).toBe('Save as PDF');
    expect(saveButton(view).disabled).toBe(false);
    expect(note(view)[0].textContent).toBe(PDF_WINDOW_BLOCKED);
    openWindow();
    fireEvent.click(saveButton(view));
    await waitFor(() => expect(pulse(view)).toBe('true'));
    expect(note(view)[0].textContent).toBe('');
    expect(window.open).toHaveBeenCalledTimes(2);
  });

  it('US-18 AC7 and US-44 AC3: a rejected reminder signup lets me edit and retry', async () => {
    mocks.sendGuestReport.mockRejectedValueOnce(new Error('offline'));
    const view = showPlan();
    const input = view.container.querySelector<HTMLInputElement>('#reminderEmail')!;
    fireEvent.change(input, { target: { value: 'reader@example.com' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await view.findByText('Failed to send. Please try again.');
    expect(input.value).toBe('reader@example.com');
    fireEvent.change(input, { target: { value: 'next@example.com' } });
    expect(view.queryByText('Failed to send. Please try again.')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Remind me' }));
    await waitFor(() => expect(mocks.markReportEmailCaptured).toHaveBeenCalledOnce());
    expect(mocks.sendGuestReport).toHaveBeenLastCalledWith('next@example.com');
    expect(window.open).not.toHaveBeenCalled();
  });

  it('US-18 AC7: a failed print keeps the address and lets me retry with the button', async () => {
    mocks.skip.value = false;
    throwingWindow();
    const view = showPlan();
    const input = view.container.querySelector<HTMLInputElement>('#guestEmail')!;
    fireEvent.change(input, { target: { value: 'reader@example.com' } });
    fireEvent.click(view.getByRole('button', { name: GUEST_CAPTURE_BUTTON_LABEL }));
    const box = input.closest('.email-capture')!;
    await waitFor(() => expect(box.querySelector('button')!.disabled).toBe(false));
    expect(caught).toHaveLength(0);
    expect(input.value).toBe('reader@example.com');
    expect(mocks.sendGuestReport).not.toHaveBeenCalled();
    expect(mocks.markReportEmailCaptured).not.toHaveBeenCalled();
    expect(box.querySelector('[role=alert]')?.textContent).toBe('Failed to send. Please try again.');
    expect([...note(view)].map((n) => n.textContent)).toEqual(['']); // no Save as PDF on screen: the region says nothing (P10)
    openWindow();
    fireEvent.click(view.getByRole('button', { name: GUEST_CAPTURE_BUTTON_LABEL }));
    await waitFor(() => expect(view.container.querySelector('#guestEmail')).toBeNull());
    expect(window.open).toHaveBeenCalledTimes(2);
    expect(mocks.sendGuestReport).toHaveBeenCalledOnce();
    expect(mocks.markReportEmailCaptured).toHaveBeenCalledOnce();
    expect(note(view)[0].textContent).toBe('');
  });
});
