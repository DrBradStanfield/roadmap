// @vitest-environment jsdom
/** US-73 AC23 and US-77 AC48: the web's My health draws what health-core decides, never its own copy. The section
 *  headings and shortcut words come from TOPICS, and whether Blood tests lists a saved PSA from planRows.listsPsa.
 *  The shared table and field are wrapped here so their answers are marked (headings and shortcuts) or flipped (PSA):
 *  a web that kept its own words or its own PSA rule fails. Rendered whole over a real store; synthetic records. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor, within } from '@testing-library/react';
import { openRecordSheet } from '../testing/record-sheet';
import { addMeasurement, saveScreening, getShownErase, loadAllHistorySync } from '../lib/roadmap-data';
import { DAY, RECORDS, rowNamed, show } from './HealthTool.my-health.test-helpers';
import { seedGuest } from '../testing/health-tool-harness';
import { trackProductEvent } from '../lib/server-api';

const flip = vi.hoisted(() => ({ psa: false, offer: false }));
vi.mock('@roadmap/health-core/plan-sections', async (original) => {
  const real = await original<typeof import('@roadmap/health-core/plan-sections')>();
  return { ...real, TOPICS: real.TOPICS.map((t) => ({ ...t, title: `${t.title}.`, shortcut: `${t.shortcut}!` })) };
});
vi.mock('@roadmap/health-core/record-plan-rows', async (original) => {
  const real = await original<typeof import('@roadmap/health-core/record-plan-rows')>();
  return {
    ...real,
    phonePlanRows: (...args: Parameters<typeof real.phonePlanRows>) => {
      const rows = real.phonePlanRows(...args);
      if (flip.offer) return { ...rows, offersPsa: !rows.offersPsa };
      return flip.psa ? { ...rows, listsPsa: !rows.listsPsa } : rows;
    },
  };
});

// jsdom keeps one history for the file: an earlier test's open sheet is not this page's.
beforeEach(() => history.replaceState(null, ''));

const woman = async () => {
  await seedGuest({ sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 3, unitSystem: 'si' }, [['weight', 70], ['psa', 1.2]], [], DAY);
};
const man = RECORDS['a man of 66 who will screen, PSA 6.5, a former smoker'];
const psaRow = async (record: () => Promise<void>) => rowNamed(await show(record), '[data-topic="bloodTests"]', 'PSA');

describe('US-73 AC23: headings and shortcuts from the shared table', () => {
  it('each heading and each shortcut says the table\'s words', async () => {
    const view = await show(man);
    const pills = [...view.container.querySelectorAll('.mh-pills .mh-pill')].map((p) => p.textContent);
    expect(pills).toEqual(['Blood tests!', 'Screening!', 'Supplements!']);
    expect(view.container.querySelector('#mh-topic-screening')!.textContent).toBe('Screening.');
    expect(view.container.querySelector('#mh-topic-bloodTests')!.textContent).toBe('Blood tests.');
  });
});

describe('US-77 AC48: a saved PSA under Blood tests, as the shared field says', () => {
  it('listed for a woman, whom no prostate question asks; not for a man the question asks', async () => {
    expect(await psaRow(woman)).toBeTruthy();
    expect(await psaRow(man)).toBeUndefined();
  });

  it('the field, not the web, decides: flipped, the rows flip too', async () => {
    flip.psa = true;
    expect(await psaRow(man)).toBeTruthy();
    expect(await psaRow(woman)).toBeUndefined();
    flip.psa = false;
  });
});

const full = RECORDS['urgent results, both cascades, a supplement'];
const willScreen = async () => {
  await full();
  await saveScreening('prostate_discussion', 'will_screen', getShownErase());
};

it.each(['Back', 'browser Back', 'Escape'])('US-77 AC48: %s returns focus to the saved PSA in the sheet', async action => {
  const view = await show(man);
  const sheet = openRecordSheet(view, /prostate/i);
  const previous = sheet.getByText(/6\.5 ng\/mL/);
  fireEvent.click(previous);
  const page = view.container.querySelector<HTMLElement>('.md-page')!;
  expect(page?.querySelector('.md-page-title')?.textContent).toBe('PSA');
  expect(view.container.querySelector('dialog[open]')).toBeNull();
  expect(page.querySelector('.md-page-empty')?.textContent).toBe('A trend shows once there is another value.');
  expect(within(page).getByText('Correct')).toBeTruthy();
  if (action === 'Escape') fireEvent.keyDown(page, { key: 'Escape' });
  else if (action === 'browser Back') history.back();
  else fireEvent.click(within(page).getByText(/Back/));
  await waitFor(() => expect(document.activeElement === previous).toBe(true));
  expect(previous.closest('dialog')?.open).toBe(true);
});

it('US-77 AC48: saved values in the full record use in-page controls', async () => {
  const view = await show(async () => {
    await willScreen();
    await addMeasurement('psa', 2, DAY, getShownErase());
  });
  openRecordSheet(view, /prostate/i);
  expect(view.container.querySelector('.previous-value')).toBeTruthy();
  expect(view.container.querySelector('[href="#health-history"]')).toBeNull();
});

function addForm(view: Awaited<ReturnType<typeof show>>) {
  const form = within(view.container.querySelector<HTMLElement>('.mh-add-test')!);
  fireEvent.click(form.getByText('+ Add a blood test'));
  return form;
}

it.each([false, true])('US-73 AC8: the PSA option follows offersPsa with the answer flipped %s', async flipped => {
  flip.offer = flipped;
  try {
    for (const [seed, offered] of [[full, true], [RECORDS['a known minor'], false]] as const) {
      const view = await show(seed);
      const form = addForm(view);
      expect(!!form.queryByRole('option', { name: 'PSA' })).toBe(offered !== flipped);
      fireEvent.click(within(view.container).getByText('All results as a table'));
      const table = within(view.container.querySelector<HTMLElement>('.md-table')!);
      fireEvent.click(table.getByText('+ Add a blood test'));
      expect(!!table.queryByRole('option', { name: 'PSA' })).toBe(offered !== flipped);
    }
  } finally { flip.offer = false; }
});

it.each([false, true])('US-73 AC8: one PSA per day in one place, will screen %s', async screening => {
  const view = await show(screening ? willScreen : full);
  const added = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'lab_row_added');
  vi.mocked(trackProductEvent).mockClear();
  for (const result of ['2.1', '2.4']) {
    const form = addForm(view);
    fireEvent.change(form.getByRole('combobox'), { target: { value: 'psa' } });
    expect(form.getByText('ng/mL')).toBeTruthy();
    fireEvent.change(form.getByLabelText('Result'), { target: { value: result } });
    fireEvent.click(form.getByText('Save'));
    if (result === '2.4') {
      expect(form.getByRole('alert').textContent).toBe('That test already has 2.1 ng/mL for that date.');
      fireEvent.click(await form.findByText(/Replace 2.1 ng\/mL/));
    }
    await form.findByText('+ Add a blood test');
    expect(added()).toEqual([['lab_row_added']]);
  }
  expect(loadAllHistorySync().filter(m => m.metricType === 'psa').map(m => m.value)).toEqual([2.4]);
  const row = rowNamed(view, '[data-topic="bloodTests"]', 'PSA');
  expect(!!row).toBe(!screening);
  openRecordSheet(view, /prostate/i);
  const field = view.container.querySelector('.previous-value');
  expect(!!field).toBe(screening);
  expect((field ?? row)?.textContent).toContain('2.4');
});
