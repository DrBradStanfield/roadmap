// @vitest-environment jsdom
import { seed, fileRows, renderTool, row } from './HealthTool.my-data-rows.test-helpers';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { RemovalProvider, RemoveValue } from './RemoveValue';
import { StorageError } from '@roadmap/health-core/adapter';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { correctValue as correctRecord } from '@roadmap/health-core/record-edits';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { placeHalfAlone } from '../testing/health-tool-harness';
import { currentSaveStatus, flushRoadmapStore, correctValue, getShownErase, initRoadmapStore, loadAllHistorySync } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { formatShortDate } from '../lib/constants';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  vi.mocked(trackProductEvent).mockClear();
});
const events = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'value_removed');
const remove = /^Remove /;
const dialog = () => screen.getByRole('dialog', { name: 'Remove this value?' });
const confirm = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove this value' }));
async function open(label: string) {
  await seed();
  const view = await renderTool();
  fireEvent.click(row(view, label));
  const page = view.container.querySelector<HTMLElement>('.md-page')!;
  const button = within(page).getAllByRole('button', { name: remove })[0];
  fireEvent.click(button);
  return { view, page, button };
}

it('US-04 AC12 shows the day, focuses Keep it and restores focus on Keep or keyboard cancellation', async () => {
  const { page, button } = await open('LDL cholesterol');
  expect(button.textContent).toBe('Remove');
  expect(within(page).getByRole('button', { name: 'Remove ' + formatShortDate('2026-10-12') })).toBe(button);
  expect(button.getAttribute('aria-labelledby')?.split(' ')).toContain(page.querySelector('.md-history-day')!.id);
  expect(dialog().textContent).toContain(`LDL cholesterol 3.4 mmol/L, ${formatShortDate('2026-10-12')}. It will stop counting towards your plan. Your record keeps it, marked as an error.`);
  const keep = within(dialog()).getByRole('button', { name: 'Keep it' });
  expect(document.activeElement).toBe(keep);
  fireEvent.click(keep);
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  fireEvent(dialog(), new Event('cancel', { cancelable: true }));
  expect(document.activeElement).toBe(button);
  expect(page.querySelectorAll('.md-history-row')).toHaveLength(2);
  expect(fileRows('ldl').every(r => r.status === 'active')).toBe(true);
  expect(events()).toEqual([]);
});

it('US-04 AC12 the earlier day becomes latest in history and plan and replaces the chart with the single point hint', async () => {
  const { view, page } = await open('LDL cholesterol');
  await waitFor(() => expect(page.querySelector('canvas')).toBeTruthy());
  confirm();
  await waitFor(() => expect(page.querySelectorAll('.md-history-row')).toHaveLength(1));
  expect(page.querySelector('.md-page-latest-value')?.textContent).toBe('2.9');
  expect(page.querySelector('canvas')).toBeNull();
  expect(page.textContent).toContain('A trend shows once there is another value.');
  expect(document.activeElement).toBe(page.querySelector('.md-page-title'));
  fireEvent.click(within(page).getByText('‹ Back'));
  await waitFor(() => expect(row(view, 'LDL cholesterol').querySelector('.md-row-value')?.textContent).toBe('2.9'));
  expect(events()).toEqual([['value_removed']]);
});

it('US-04 AC12 a connected record retries removal of its last core result when back online', async () => {
  const cloud = new MemoryAdapter();
  localStorage.setItem('health_roadmap_backend', cloud.id);
  await initRoadmapStore(cloud);
  const { page } = await open('HbA1c');
  const write = vi.spyOn(cloud, 'write').mockRejectedValueOnce(
    new StorageError('offline', undefined, new TypeError('Failed to fetch'), undefined, undefined, 'may-have-landed'),
  );
  confirm();
  await within(page).findByText('No values yet.');
  expect(page.querySelector('.md-page-latest')).toBeNull();
  await waitFor(() => expect(currentSaveStatus()).toBe('not-saved-on-device'));
  window.dispatchEvent(new Event('online'));
  await waitFor(() => expect(currentSaveStatus()).toBe('saved'));
  expect(write).toHaveBeenCalledTimes(2);
  expect(trackProductEvent).toHaveBeenCalledWith('save_retry', { trigger: 'online', outcome: 'landed' });
  expect(events()).toEqual([['value_removed']]);
});

it('US-04 AC12 both pressure halves leave together', async () => {
  const { page } = await open('Blood pressure');
  expect(dialog().textContent).toContain('126/80 mmHg');
  confirm();
  await waitFor(() => expect(page.querySelector('.md-page-latest-value')?.textContent).toBe('132/84'));
  await flushRoadmapStore();
  for (const metric of ['systolic_bp', 'diastolic_bp']) {
    expect(fileRows(metric).filter(r => r.status === 'entered-in-error')).toHaveLength(1);
  }
  expect(events()).toEqual([['value_removed']]);
});

it('US-04 AC12 refuses the row because this device already corrected it', async () => {
  await open('Weight');
  const id = fileRows('weight').find(r => r.value === 81)!.id;
  await correctValue(id, 82, getShownErase());
  confirm();
  await screen.findByText('Not saved: your record changed since you asked.');
  expect(loadAllHistorySync().some(r => r.metricType === 'weight' && r.value === 82)).toBe(true);
  expect(events()).toEqual([]);
});

it('US-04 AC12 a failed body measure save keeps the edit pending for the usual retry', async () => {
  const { page } = await open('Weight');
  vi.spyOn(LocalStorageAdapter.prototype, 'write').mockRejectedValueOnce(new Error('failed'));
  confirm();
  await waitFor(() => expect(page.querySelectorAll('.md-history-row')).toHaveLength(1));
  await waitFor(() => expect(currentSaveStatus()).toBe('not-saved'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fileRows('weight').every(r => r.status === 'active')).toBe(true);
  await flushRoadmapStore();
  expect(currentSaveStatus()).toBe('saved');
  expect(fileRows('weight').find(r => r.value === 81)?.status).toBe('entered-in-error');
  expect(events()).toEqual([['value_removed']]);
});

it('US-04 AC12 the results table leaves removal to the value pages', async () => {
  await seed();
  const view = await renderTool();
  fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
  const table = view.container.querySelector<HTMLElement>('.md-table')!;
  table.querySelectorAll<HTMLButtonElement>('.alr-group-header').forEach(group => fireEvent.click(group));
  expect(within(table).getByText('Sodium')).toBeTruthy();
  fireEvent.click(within(table).getByText('3.4').closest('button')!);
  const input = document.activeElement as HTMLInputElement;
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(document.activeElement?.textContent).toContain('3.4');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fileRows('ldl').every(r => r.status === 'active')).toBe(true);
  expect(within(table).queryAllByRole('button', { name: /^Remove( |$)/ })).toHaveLength(0);
});

it('US-04 AC12 removing the last added lab leaves its named page ready for re-entry', async () => {
  const { page: root } = await open('Sodium');
  const page = within(root);
  expect(dialog().textContent).toContain('Sodium 139 mmol/L');
  confirm();
  await page.findByText('No values yet.');
  expect(page.getByRole('heading', { name: 'Sodium' })).toBe(document.activeElement);
  expect(page.getByRole('button', { name: '+ Add a value' })).toBeTruthy();
});

it('US-04 AC12 refuses a lone half because a fresh read added its other half', async () => {
  await seed();
  const day = '2026-10-22T00:00:00.000Z';
  await placeHalfAlone('systolic_bp', 121, day, true);
  const view = await renderTool();
  fireEvent.click(row(view, 'Blood pressure'));
  const half = screen.getByText('121/— mmHg').closest<HTMLElement>('li')!;
  fireEvent.click(within(half).getByRole('button', { name: remove }));
  await placeHalfAlone('diastolic_bp', 77, day);
  confirm();
  await screen.findByText('Not saved: your record changed since you asked.');
  for (const metric of ['systolic_bp', 'diastolic_bp']) {
    expect(fileRows(metric).find(r => r.recordedAt === day)?.status).toBe('active');
  }
  expect(trackProductEvent).not.toHaveBeenCalledWith('value_removed');
});

it('US-04 AC12 a racing correction survives because removal marks only the original pressure rows', async () => {
  await open('Blood pressure');
  const id = fileRows('diastolic_bp').find(r => r.value === 80)!.id;
  const top = fileRows('systolic_bp').find(r => r.value === 126)!.id;
  const other = new LocalStorageAdapter();
  vi.spyOn(LocalStorageAdapter.prototype, 'write').mockImplementationOnce(async (name, body, version) => {
    const stored = other.readSync(name);
    const edit = correctRecord(stored.body as RoadmapFile, { id, newValue: 78, now: new Date().toISOString() });
    if (!edit.ok) throw Error(edit.reason);
    other.writeSync(name, edit.file, stored.version);
    return other.writeSync(name, body, version);
  });
  confirm();
  await waitFor(() => expect(events()).toEqual([['value_removed']]));
  await flushRoadmapStore();
  // The correction saved both numbers again (US-03 AC13), so the corrected pair stays whole.
  for (const [metric, original] of [['systolic_bp', top], ['diastolic_bp', id]] as const) {
    expect(fileRows(metric).find(r => r.id === original)?.status).toBe('entered-in-error');
    expect(fileRows(metric).find(r => r.correctsId === original)?.status).toBe('active');
  }
});

it('US-04 AC12 a lone half can leave history without changing the latest complete reading', async () => {
  await seed();
  await placeHalfAlone('diastolic_bp', 77, '2026-10-22T00:00:00.000Z', true);
  const view = await renderTool();
  fireEvent.click(row(view, 'Blood pressure'));
  const page = view.container.querySelector<HTMLElement>('.md-page')!;
  const half = within(page).getByText('—/77 mmHg').closest<HTMLElement>('li')!;
  fireEvent.click(within(half).getByRole('button', { name: remove }));
  expect(screen.getByRole('dialog').textContent).toContain('—/77 mmHg');
  confirm();
  await waitFor(() => expect(within(page).queryByText('—/77 mmHg')).toBeNull());
  expect(page.querySelector('.md-page-latest-value')?.textContent).toBe('126/80');
  await flushRoadmapStore();
  expect(fileRows('diastolic_bp').find(r => r.value === 77)?.status).toBe('entered-in-error');
});

it('US-04 AC12 an erase from another device closes the question, so no erased value stays on screen', () => {
  const page = (erase: string) => <RemovalProvider erase={erase} reread={async () => {}}>
    <span id="day">12 Oct</span><RemoveValue ids={['a']} label="LDL cholesterol" value="3.4 mmol/L" day="2026-10-12" dayId="day"/>
  </RemovalProvider>;
  const view = render(page('before'));
  fireEvent.click(screen.getByRole('button', { name: remove }));
  expect(dialog().textContent).toContain('3.4 mmol/L');
  view.rerender(page('after'));
  expect(screen.queryByRole('dialog')).toBeNull();
});
