// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import { getShownErase, saveScreening } from '../lib/roadmap-data';
import { recordOnDisk, seedGuest, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { openRecordSheet } from '../testing/record-sheet';
import { HealthTool } from './HealthTool';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({
  ...(await original<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

useHealthToolLifecycle({ fakeTimers: true });

async function box(id: string) {
  await seedGuest({ sex: 'male', birthYear: 1960, birthMonth: 1, heightCm: 178, unitSystem: 'si' });
  if (id === 'psa-input') await saveScreening('prostate_discussion', 'will_screen', getShownErase());
  const view = render(<HealthTool />);
  const { container } = view;
  if (id === 'psa-input') {
    await waitFor(() => expect(container.querySelector('[data-topic="screening"] .mh-record-row')).toBeTruthy());
    openRecordSheet(view, /prostate/i);
  }
  const input = await waitFor(() => {
    const element = container.querySelector<HTMLInputElement>('#' + id);
    expect(element?.type).toBe('text');
    return element!;
  });
  act(() => input.focus());
  return input;
}

function insert(input: HTMLInputElement, value: string, inputType = 'insertText') {
  const code = value.charCodeAt(value.length - 1);
  // React's beforeinput in jsdom is the keypress.
  if (inputType === 'insertText' && !fireEvent.keyPress(input, { key: value.slice(-1), charCode: code, which: code })) return;
  fireEvent.input(input, { inputType, data: value.slice(-1), target: { value } });
}

describe('US-25 AC67 number inputs', () => {
  it.each(['heightCm', 'weightKg', 'psa-input'])('%s keeps five whole digits and accepts a paste', async id => {
    const input = await box(id);
    insert(input, '12345', 'insertFromPaste');
    expect(input.value).toBe('12345');
    insert(input, '123456');
    expect(input.value).toBe('12345');
    insert(input, '123456', 'insertFromPaste');
    expect(input.value).toBe('123456');
    insert(input, '1234567');
    expect(input.value).toBe('1234567');
  });

  it.each(['6.523', '6.5234'])('typing %s saves one PSA at the accepted precision and allows a same-day correction', async typed => {
    const input = await box('psa-input');
    const date = input.parentElement!.querySelector('input[type=date]')!;
    fireEvent.change(date, { target: { value: '2025-01-14' } });
    for (let i = 1; i <= typed.length; i++) insert(input, typed.slice(0, i));
    expect(input.value).toBe('6.523');
    act(() => input.blur());
    await wait(700);
    const rows = toOldShape(await recordOnDisk()).measurements.filter(row => row.metricType === 'psa');
    expect(rows.map(row => [row.value, row.recordedAt.slice(0, 10), row.status])).toEqual([[6.523, '2025-01-14', 'active']]);
    act(() => input.focus());
    fireEvent.change(date, { target: { value: '2025-01-14' } });
    insert(input, '4');
    act(() => input.blur());
    await wait(700);
    const corrected = toOldShape(await recordOnDisk()).measurements.filter(row => row.metricType === 'psa');
    expect(corrected.sort((a, b) => a.status.localeCompare(b.status)).map(r => [r.value, r.recordedAt.slice(0, 10), r.status])).toEqual([
      [4, '2025-01-14', 'active'], [6.523, '2025-01-14', 'entered-in-error'],
    ]);
  });
});
