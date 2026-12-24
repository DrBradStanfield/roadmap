// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

const flags = vi.hoisted(() => ({ shopify: true }));
const connect = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/lib/build-flags', async (original) => ({ ...(await original<object>()), get SHOPIFY_SURFACE() { return flags.shopify; } }));
vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../src/lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./connect', async (original) => ({ ...(await original<object>()), prepareSwitch: vi.fn(async () => {}), adapterFor: () => ({ connect }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = vi.fn();
});
beforeEach(() => { vi.resetModules(); sessionStorage.clear(); connect.mockClear(); });
afterEach(cleanup);

const pick = async (shopify: boolean, name: string) => {
  flags.shopify = shopify;
  const { BackendPickerModal } = await import('./backend-picker');
  const { getByText } = render(<BackendPickerModal current="local" onClose={() => {}} />);
  const option = getByText(name).closest('button')!;
  const note = option.querySelector('.hr-opt-note')?.textContent;
  fireEvent.click(option);
  await waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
  return { note, marker: sessionStorage.getItem('hr_newsletter_shown') };
};

it.each([['Google Drive', 'Google', 'google-drive'], ['Dropbox', 'Dropbox', 'dropbox']])('US-18 AC10: %s on the store names the newsletter and marks the pick', async (name, company, id) => {
  expect(await pick(true, name)).toEqual({
    note: `${company} also shares your email address. We use it for check-up reminders and the MicroVitamin newsletter (Dr Brad’s supplement company). Unsubscribe anytime.`,
    marker: id,
  });
});

it('US-18 AC10: the self-hosted build names reminders only and marks nothing', async () => {
  expect(await pick(false, 'Dropbox')).toEqual({
    note: 'Dropbox also shares your email address. We use it only to remind you when a check-up or blood test is due.',
    marker: null,
  });
});
