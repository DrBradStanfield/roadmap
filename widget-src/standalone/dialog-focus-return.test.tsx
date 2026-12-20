// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, fireEvent, cleanup, act, screen } from '@testing-library/react';

vi.mock('../src/storage', () => ({
  GoogleDriveAdapter: class {},
  GitHubAdapter: class {},
  WebDavAdapter: class {},
  isSyncPending: () => false,
  SYNC_PENDING_EVENT: 'hr:sync-pending',
  SAVE_STATUS_EVENT: 'hr:save-status',
  gisReady: () => true,
  preloadGis: () => undefined,
}));
vi.mock('./google-config', () => ({ googleDriveConfig: () => ({}) }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./reminders', () => ({ remindersSupported: () => false }));
vi.mock('./reminders-control', () => ({ RemindersControl: () => null }));
vi.mock('./connect', () => ({
  storageState: (backend: string) => (backend === 'local' ? 'guest' : 'cloud'),
  prepareSwitch: vi.fn(),
  liftLocalInto: vi.fn(),
  adapterFor: () => null,
  finishFormConnect: vi.fn(),
  logOff: vi.fn(),
  connectRefusal: () => null,
  rememberSignIn: vi.fn(() => true),
  forgetBackend: vi.fn(),
}));
import { SyncControl } from './sync-control';
import { openBackendPicker } from '../src/lib/storage-notice';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
    this.querySelector('button')?.focus();
  };
  HTMLDialogElement.prototype.close = vi.fn();
});
afterEach(() => { cleanup(); });

const dialog = () => document.querySelector('dialog') as HTMLDialogElement | null;
const closeButton = () => dialog()!.querySelector('button.hr-modal-close') as HTMLButtonElement;

describe('US-09 AC34: the storage picker gives the focus back to the button that opened it', () => {
  it('opened from the provider name, closed with ×', () => {
    render(<SyncControl backend="dropbox" />);
    const provider = screen.getByRole('button', { name: 'Dropbox' });
    act(() => { provider.focus(); });
    act(() => { fireEvent.click(provider); });
    // The first focus is the picker's title (design re-check 2026-11-06), inside the dialog.
    expect(document.activeElement).toBe(dialog()!.querySelector('h2'));
    act(() => { fireEvent.click(closeButton()); });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(provider);
  });

  it('closed with × after a provider is chosen, which re-renders it while open', () => {
    render(<SyncControl backend="dropbox" />);
    const provider = screen.getByRole('button', { name: 'Dropbox' });
    act(() => { provider.focus(); });
    act(() => { fireEvent.click(provider); });
    // Choosing GitHub swaps the list for its form: the picker re-renders, and
    // nothing inside it may become the element to give the focus back to.
    act(() => { closeButton().focus(); });
    act(() => { fireEvent.click(screen.getByText('GitHub')); });
    expect(screen.getByText('Connect GitHub', { selector: 'h2' })).toBeTruthy();
    expect(document.activeElement).toBe(closeButton());
    act(() => { fireEvent.click(closeButton()); });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(provider);
  });

  it('closed with Escape', () => {
    render(<SyncControl backend="dropbox" />);
    const provider = screen.getByRole('button', { name: 'Dropbox' });
    act(() => { provider.focus(); });
    act(() => { fireEvent.click(provider); });
    expect(document.activeElement).toBe(dialog()!.querySelector('h2'));
    act(() => { fireEvent(dialog()!, new Event('cancel', { cancelable: true })); });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(provider);
  });
});

describe('US-14 AC15: a Safari-style click (no focus move) still gets the focus back on close', () => {
  function typedInEarlier() {
    const earlier = screen.getByRole('textbox', { name: 'Earlier box' });
    act(() => { earlier.focus(); });
    return { earlier, earlierFocus: vi.spyOn(earlier, 'focus') };
  }

  it.each([
    ['the × button', () => fireEvent.click(closeButton())],
    ['Escape', () => fireEvent(dialog()!, new Event('cancel', { cancelable: true }))],
  ])('storage picker closed with %s: back on the provider button, without scrolling', (_how, close) => {
    render(<><input aria-label="Earlier box" /><SyncControl backend="dropbox" /></>);
    const { earlierFocus } = typedInEarlier();
    const provider = screen.getByRole('button', { name: 'Dropbox' });
    const providerFocus = vi.spyOn(provider, 'focus');
    act(() => { fireEvent.click(provider); });
    expect(document.activeElement).toBe(dialog()!.querySelector('h2'));
    act(() => { close(); });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(provider);
    expect(providerFocus).toHaveBeenCalledWith({ preventScroll: true });
    expect(earlierFocus).not.toHaveBeenCalled();
  });

  it('a picker opened with no control behind it (openBackendPicker() bare) moves the focus nowhere on close', () => {
    render(<><input aria-label="Earlier box" /><SyncControl backend="dropbox" /></>);
    const { earlierFocus } = typedInEarlier();
    act(() => { openBackendPicker(); });
    act(() => { fireEvent.click(closeButton()); });
    expect(dialog()).toBeNull();
    expect(earlierFocus).not.toHaveBeenCalled();
  });
});
