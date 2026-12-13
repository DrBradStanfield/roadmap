// @vitest-environment jsdom
// US-11 AC17: each reader of a browser entry an erase stamp may wrap (a matrix draft, a stored original, an
// Lp(a) kept answer) reads the plain shape and the stamped one alike. Synthetic values; the erase is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { BloodTestTimeline } from '../components/BloodTestTimeline';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { BT_TIMELINE_DRAFT_KEY, chosenRecord, DOC_KEY_PREFIX, LPA_CHECK_KEPT_KEY, noteDevicePage } from './storage';

// This page's record is open, on this device: the drafts it keeps are its own (US-11 AC6).
noteDevicePage();

const ERASE = JSON.stringify([1, '2026-12-13T09:00:00.000Z']);
const stamped = (value: unknown) => JSON.stringify({ erase: ERASE, value });

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); localStorage.clear(); });

describe('US-11 AC17: a stored original reads in both shapes', () => {
  const url = `data:application/pdf;base64,${btoa('synthetic')}`;
  it.each([['plain', url], ['stamped', stamped(url)]])('%s', async (_, stored) => {
    localStorage.setItem(`${DOC_KEY_PREFIX}doc`, stored);
    const blob = await new LocalStorageAdapter().readDocument('doc');
    expect([blob.type, await blob.text()]).toEqual(['application/pdf', 'synthetic']);
  });
});

describe('US-11 AC17, AC18: a matrix draft restores in both shapes, and only under the erase the page shows', () => {
  const draft = { draft: { values: { hdl: '1.4' } }, backfills: {}, meta: {} };
  // No record is open here: the page shows no erase (''), so a draft this page stored carries that.
  it.each([
    ['plain', JSON.stringify(draft), '1.4'],
    ['stamped under the erase the page shows, on this record', JSON.stringify({ erase: '', record: chosenRecord(), value: draft }), '1.4'],
    ['stamped under that erase on another record', JSON.stringify({ erase: '', record: JSON.stringify(['memory', null]), value: draft }), ''],
    ['stamped under another erase', stamped(draft), ''],
  ])('%s', (_, stored, shown) => {
    localStorage.setItem(BT_TIMELINE_DRAFT_KEY, stored);
    const view = render(<BloodTestTimeline bloodTestHistory={[]} unitSystem="si" unitOverrides={{}} onToggleFieldUnit={() => ({ from: 'si', to: 'conventional' })}
      onSaveBatch={vi.fn()} onCorrectValue={vi.fn()} isSaving={false} grading={{}} hasApiResponse/>);
    const hdl = [...view.container.querySelectorAll('.bt-row')]
      .find((r) => r.querySelector('.bt-name-label')?.textContent === 'HDL cholesterol')!.querySelector('.bt-cell-draft input') as HTMLInputElement;
    expect(hdl.value).toBe(shown);
  });
});

describe('US-11 AC17: an Lp(a) kept answer counts in both shapes', () => {
  const lpa = (id: string): ApiMeasurement => ({
    id, metricType: 'lpa', value: 37.44, recordedAt: '2026-09-18T00:00:00.000Z',
    createdAt: '2026-09-20T04:00:00.000Z', source: 'manual', status: 'active',
  });
  it.each([['plain', ['r1']], ['stamped', [{ id: 'r1', erase: ERASE }]]])('%s', async (_, stored) => {
    localStorage.setItem(LPA_CHECK_KEPT_KEY, JSON.stringify(stored));
    vi.resetModules();
    const { lpaRowsToCheck } = await import('./lpa-unit');
    expect(lpaRowsToCheck([lpa('r1'), lpa('r2')], 'conventional').map((c) => c.row.id)).toEqual(['r2']);
  });
});

describe('US-11 AC17: keeping an Lp(a) answer keeps the stamps already stored', () => {
  it('a stamped answer another tab stored stays stamped, and the new id is added', async () => {
    const theirs = { id: 'r0', erase: ERASE, record: 'memory|id-at-load' };
    localStorage.setItem(LPA_CHECK_KEPT_KEY, JSON.stringify([theirs]));
    vi.resetModules();
    (await import('./storage')).noteDevicePage(); // this page is on the chosen record
    const { keepLpaAsIs } = await import('./lpa-unit');
    keepLpaAsIs('r1');
    // This version stamps the new answer with its erase (none shown here) and record (US-11 AC18).
    expect(JSON.parse(localStorage.getItem(LPA_CHECK_KEPT_KEY)!)).toEqual([theirs, { id: 'r1', erase: '', record: chosenRecord() }]);
  });

  it('a draft or an original with more keys beside erase and value still reads', async () => {
    localStorage.setItem(`${DOC_KEY_PREFIX}doc`, JSON.stringify({ erase: ERASE, record: 'memory|id-at-load', value: `data:application/pdf;base64,${btoa('synthetic')}` }));
    const blob = await new LocalStorageAdapter().readDocument('doc');
    expect(await blob.text()).toBe('synthetic');
  });
});
