// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { recordOnDisk, seedGuest, settle, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { openRecordSheet, recordButton } from '../testing/record-sheet';
import { AddLabTest } from './AddLabTest';
import { HealthTool } from './HealthTool';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
useHealthToolLifecycle();

const ONE_NUMBER = 'Type one decimal number, without signs, < > or spaces';
const NOT_OFFERED = 'That is not an answer this medicine offers.';

async function page() {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [['weight', 92], ['ldl', 4.4]], [['statin', 'atorvastatin', 10]]);
  const view = render(<HealthTool />);
  await waitFor(() => expect(recordButton(view, /^Statin/)).toBeTruthy());
  await settle(300);
  return view;
}

/** What the box says: its description, whether that is an alert, and its invalid mark. */
function said(box: HTMLElement) {
  const line = document.getElementById(box.getAttribute('aria-describedby') ?? '');
  return { text: line?.textContent ?? null, role: line?.getAttribute('role') ?? null, invalid: box.getAttribute('aria-invalid') };
}
const SILENT = { text: null, role: null, invalid: null };

it('US-79 AC35a a typed medicine dose Save cannot take says why under the box, and a good one saves', async () => {
  const view = await page();
  const sheet = openRecordSheet(view, /^Statin/);
  const save = sheet.getByText<HTMLButtonElement>('Save');
  fireEvent.change(sheet.getByLabelText('Medicine'), { target: { value: 'pitavastatin' } });
  expect([save.disabled, sheet.queryByRole('alert')], 'no dose picked, nothing typed').toEqual([true, null]);
  fireEvent.change(sheet.getByLabelText('Dose'), { target: { value: 'typed' } });
  const box = view.container.querySelector<HTMLInputElement>('dialog input')!;
  const type = (value: string) => { fireEvent.change(box, { target: { value } }); return { ...said(box), off: save.disabled }; };
  expect({ ...said(box), off: save.disabled }).toEqual({ ...SILENT, off: true });
  for (const [typed, text] of [
    ['2,500', 'Did you mean 2500 or 2.5?'], ['1,234,567', 'Type the number without commas.'],
    ['15 mg', ONE_NUMBER], ['5mg', ONE_NUMBER], ['<5', ONE_NUMBER], ['-3', ONE_NUMBER], ['1.2.3', 'Enter a number'],
    ['20000', NOT_OFFERED], ['10000.5', NOT_OFFERED], ['0', NOT_OFFERED],
  ]) expect(type(typed), typed).toEqual({ text, role: 'alert', invalid: 'true', off: true });
  for (const typed of ['10000', '15', '15 ', '2,5']) expect(type(typed), typed).toEqual({ ...SILENT, off: false });
  expect(type('   ')).toEqual({ ...SILENT, off: true });
  type('20000');
  fireEvent.change(sheet.getByLabelText('Status'), { target: { value: 'notTaking' } });
  expect(sheet.queryByRole('alert')).toBeNull();
  expect(save.disabled).toBe(false);
  fireEvent.change(sheet.getByLabelText('Status'), { target: { value: 'taking' } });
  fireEvent.change(view.container.querySelector('dialog input')!, { target: { value: '2,5' } });
  fireEvent.click(save);
  await settle(700);
  expect((await recordOnDisk()).medications.find(m => m.medicationKey === 'statin')?.doseValue).toBe(2.5);
}, 60_000);

it('US-21 AC27b a test day that is empty or still to come says so under the form', async () => {
  const view = await page();
  fireEvent.click(view.getByRole('button', { name: '+ Add a blood test' }));
  fireEvent.change(view.getByLabelText('Blood test'), { target: { value: 'ferritin' } });
  fireEvent.change(view.getByLabelText('Result'), { target: { value: '50' } });
  const day = view.getByLabelText('Day of the test') as HTMLInputElement;
  const save = view.container.querySelector<HTMLButtonElement>('.alr-add-save')!;
  const today = day.value;
  const pick = (value: string) => { fireEvent.change(day, { target: { value } }); return { ...said(day), off: save.disabled }; };
  const refused = { text: 'Choose a day up to today.', role: null, invalid: 'true', off: true };
  expect({ ...said(day), off: save.disabled }).toEqual({ ...SILENT, off: false });
  expect(pick('2999-05-01')).toEqual(refused);
  expect(pick(today)).toEqual({ ...SILENT, off: false });
  expect(pick('')).toEqual(refused);
  expect(pick('2026-01-05')).toEqual({ ...SILENT, off: false });
  view.unmount();
  const valuePage = render(<AddLabTest onAdded={() => {}} preset={{ metricName: 'ferritin', unit: 'µg/L' }}/>);
  fireEvent.click(valuePage.getByRole('button', { name: '+ Add a value' }));
  fireEvent.change(valuePage.getByLabelText('Day of the test'), { target: { value: '' } });
  expect(said(valuePage.getByLabelText('Day of the test')).text).toBe(refused.text);
}, 60_000);
