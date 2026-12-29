// @vitest-environment jsdom
import { setPhone, seed, fileRows, renderTool, row } from './HealthTool.my-data-rows.test-helpers';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { addMeasurement, correctValue, flushRoadmapStore, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';
import { HealthTool } from './HealthTool';
import { trackProductEvent } from '../lib/server-api';
import { openSettings } from '../testing/settings';

describe('US-62 AC8: one row per value on a phone', () => {
  it('name over the date; the latest value with the previous in brackets over its unit; heard as "3.4, previous 2.9"', async () => {
    await seed();
    const view = await renderTool();
    const ldl = row(view, 'LDL cholesterol');
    expect(ldl.querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    expect(ldl.querySelector('.md-row-value')!.textContent).toBe('3.4 (2.9)');
    expect(ldl.querySelector('.md-row-value')!.getAttribute('aria-hidden')).toBe('true');
    expect(ldl.querySelector('.hr-sr-only')!.textContent).toBe('3.4, previous 2.9');
    expect(ldl.querySelector('.md-row-unit')!.textContent).toBe('mmol/L');
    expect(ldl.querySelector('svg.md-row-trend path')).not.toBeNull();
    expect(ldl.querySelector('.md-row-latest')!.className).toBe('md-row-latest');

    const bp = row(view, 'Blood pressure');
    expect(bp.querySelector('.md-row-value')!.textContent).toBe('126/80 (132/84)');
    expect(bp.querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    // Weight's line is the plan's BMI (US-62 AC21); its ideal weight sits on its page.
    expect(row(view, 'Weight').querySelector('.md-row-meta')!.textContent).toMatch(/^BMI \d+(\.\d)? · Oct 2026$/);
    expect(row(view, 'Sodium').querySelector('.md-row-meta')!.textContent).toBe('Ref 135–145 · Oct 2026');
  });

  it('a first result shows the value alone; a test with no target shows the date alone; a test with no value says Add', async () => {
    await seed();
    const view = await renderTool();
    const hba1c = row(view, 'HbA1c');
    expect(hba1c.querySelector('.md-row-value')!.textContent).toBe('36');
    expect(hba1c.querySelector('.hr-sr-only')!.textContent).toBe('36');
    expect(hba1c.querySelector('svg.md-row-trend')).toBeNull();
    expect(row(view, 'Vitamin D (25-OH)').querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    const apob = row(view, 'ApoB');
    expect(apob.querySelector('.md-row-add')!.textContent).toBe('Add');
    expect(apob.querySelector('.md-row-meta')).toBeNull();
  });

  it('a returning record\'s rows show its saved values from the first render, never Add (CI WebKit, PR 421)', async () => {
    await seed();
    // The first render, before any effect or promise settles: what a slow phone paints first.
    const view = render(<HealthTool />);
    const values = () => Object.fromEntries(['HbA1c', 'LDL cholesterol', 'Weight', 'Blood pressure', 'Sodium']
      .map(name => [name, row(view, name)?.querySelector('.md-row-value')?.textContent ?? null]));
    const expected = { 'HbA1c': '36', 'LDL cholesterol': '3.4 (2.9)', 'Weight': '81.0 (84.0)', 'Blood pressure': '126/80 (132/84)', 'Sodium': '139' };
    expect(values()).toEqual(expected);
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(values()).toEqual(expected);
  });

  it('a known minor: no adult targets on the rows, waist-to-height stays (US-07 AC6)', async () => {
    const year = new Date().getFullYear() - 12;
    await seed({ sex: 'male', heightCm: 150, birthYear: year, birthMonth: 1 });
    await addMeasurement('waist', 70, '2026-10-20T00:00:00.000Z', getShownErase());
    await flushRoadmapStore();
    const view = await renderTool();
    expect(row(view, 'LDL cholesterol').querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    // The BMI's value, as a minor's tile keeps it; no adult target (US-07 AC6).
    expect(row(view, 'Weight').querySelector('.md-row-meta')!.textContent).toMatch(/^BMI \d+(\.\d)? · Oct 2026$/);
    expect(row(view, 'Blood pressure').querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    // The waist leads as its ratio to the height (US-62 AC21).
    expect(row(view, 'Waist-to-height').querySelector('.md-row-meta')!.textContent).toBe('70 cm · Oct 2026');
  });
});

describe('US-62 AC15: the iPhone\'s symbols', () => {
  it('each section title carries its tinted symbol, and each plan card its category square, hidden from screen readers', async () => {
    await seed();
    const view = await renderTool();
    const panel = view.container.querySelector<HTMLElement>('.health-input-panel')!;
    const symbols = [['Weight & blood sugar', 'scale'], ['Blood pressure', 'heart'], ['Cholesterol', 'artery'], ['Blood tests', 'drop'], ['Supplements', 'leaf'], [/^About you/, 'person']] as const;
    for (const [title, icon] of symbols) {
      // About you sits in Settings (US-62 AC24), a phone's Account tab (AC34): opened for it alone.
      if (icon === 'person') openSettings(view.container);
      const heading = within(icon === 'person' ? view.container.querySelector<HTMLElement>('.mh-settings')! : panel).getByRole('heading', { name: title }); // the symbol adds nothing to the name
      const symbol = heading.querySelector<HTMLElement>('.section-icon')!;
      expect(symbol.dataset.icon).toBe(icon);
      expect(symbol.getAttribute('aria-hidden')).toBe('true');
      expect(symbol.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
    // Design review 2026-11-06 (US-62 AC18): My health's cards are one calm style, no category
    // square or chip; a status shows only as its word and dot.
    const cards = await waitFor(() => {
      const found = Array.from(view.container.querySelectorAll<HTMLElement>('.mh-sections .suggestion-card'));
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    for (const card of cards) {
      expect(card.className).toContain('suggestion-card--calm');
      expect(card.querySelector('.category-icon, .suggestion-badge')).toBeNull();
      expect(card.textContent).not.toMatch(/⚠️/);
    }
  });
});

describe('US-62 AC10: the value page', () => {
  it('a tap opens it: the chart, the history newest first; Back returns to the rows', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(within(page).getByRole('heading', { name: 'LDL cholesterol' })).toBeTruthy();
    expect(page.querySelector('.md-page-target')).toBeNull();
    expect(view.container.querySelector('.health-input-panel')!.className).toContain('md-page-open');
    expect([...page.querySelectorAll('.md-history-row')].map(r => r.textContent)).toEqual([
      expect.stringContaining('3.4'), expect.stringContaining('2.9'),
    ]);
    await waitFor(() => expect(page.querySelector('canvas')).not.toBeNull());
    fireEvent.click(within(page).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(view.container.querySelector('.mh-page-host .md-page')).toBeNull());
    expect(view.container.querySelector('.health-input-panel')!.className).not.toContain('md-page-open');
  });

  // A phone has no Settings button; its Account tab holds the units (US-62 AC34).
  it.each([['phone', true, 'Account'], ['desktop', false, 'Settings']])('US-62 AC34: on a %s the units hint names where the units live', async (_, onPhone, home) => {
    setPhone(onPhone);
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Weight'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(within(page).getByText(/^To change units/).textContent).toBe(`To change units, use ${home} or All results as a table.`);
  });

  it('US-62 AC14: the title is a card title, and the chart does not repeat it (a pressure keeps its two names)', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    let page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(within(page).getByRole('heading', { name: 'LDL cholesterol' }).className).toContain('health-section-title');
    await waitFor(() => expect(page.querySelector('canvas')).not.toBeNull());
    expect(within(page).getAllByRole('heading', { name: 'LDL cholesterol' })).toHaveLength(1);
    expect(within(page).getByRole('img', { name: 'LDL cholesterol chart' })).toBeTruthy();
    fireEvent.click(within(page).getByRole('button', { name: '‹ Back' }));
    fireEvent.click(await waitFor(() => row(view, 'Blood pressure')));
    page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    await waitFor(() => expect(page.querySelectorAll('canvas')).toHaveLength(2));
    expect([...page.querySelectorAll('.metric-chart-container h3')].map(h => h.textContent)).toEqual(['Systolic', 'Diastolic']);
  });

  it('Add on a new day appends one active row, in the unit typed', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    fireEvent.change(page.querySelector('input[type="date"]')!, { target: { value: '2026-10-30' } });
    fireEvent.change(within(page).getByLabelText(/Value/), { target: { value: '2.2' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(fileRows('ldl')).toHaveLength(3));
    await flushRoadmapStore();
    const added = fileRows('ldl').find(r => r.recordedAt.startsWith('2026-10-30'))!;
    expect(added).toMatchObject({ value: 2.2, status: 'active', correctsId: null });
    expect(fileRows('ldl').filter(r => r.status === 'active')).toHaveLength(3);
    await waitFor(() => expect(row(view, 'LDL cholesterol').querySelector('.md-row-value')!.textContent).toBe('2.2 (3.4)'));
    // No health value in any event.
    for (const [, meta] of vi.mocked(trackProductEvent).mock.calls) expect(JSON.stringify(meta ?? {})).not.toMatch(/2\.2|3\.4/);
  });

  it('Add on a day that holds a value corrects it: the old row is flipped, a new row names it, one active row that day', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    fireEvent.change(page.querySelector('input[type="date"]')!, { target: { value: '2026-10-12' } });
    expect(page.querySelector('.md-add-note')!.textContent).toBe('This day has 3.4 mmol/L already. Saving corrects it.');
    fireEvent.change(within(page).getByLabelText(/Value/), { target: { value: '3.1' } });
    const old = fileRows('ldl').find(r => r.recordedAt.startsWith('2026-10-12'))!;
    fireEvent.click(within(page).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(fileRows('ldl')).toHaveLength(3));
    const day = fileRows('ldl').filter(r => r.recordedAt.startsWith('2026-10-12'));
    expect(day.find(r => r.id === old.id)).toMatchObject({ value: 3.4, status: 'entered-in-error' });
    expect(day.find(r => r.id !== old.id)).toMatchObject({ value: 3.1, status: 'active', correctsId: old.id });
  });

  it('a blood pressure on a held day corrects both halves; one changed meanwhile on another device is refused, nothing written', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Blood pressure'));
    let page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    fireEvent.click(within(page).getAllByRole('button', { name: /Correct the reading/ })[0]);
    page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect((page.querySelector('input[type="date"]') as HTMLInputElement).value).toBe('2026-10-20');
    expect((within(page).getByLabelText('Systolic (top number)') as HTMLInputElement).value).toBe('126');

    // Another writer replaces the systolic of that day before Save.
    const sys = fileRows('systolic_bp').find(r => r.recordedAt.startsWith('2026-10-20'))!;
    expect(await correctValue(sys.id, 128, getShownErase())).toBe('ok');
    await flushRoadmapStore();
    const before = JSON.stringify([fileRows('systolic_bp'), fileRows('diastolic_bp')]);
    fireEvent.change(within(page).getByLabelText('Diastolic (bottom number)'), { target: { value: '78' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(within(page).getByRole('alert').textContent).toBe('This value changed on another device, so your edit was not saved.'));
    await flushRoadmapStore();
    expect(JSON.stringify([fileRows('systolic_bp'), fileRows('diastolic_bp')])).toBe(before);
  });

  it('US-62 AC50: the row and its page say "Blood pressure" in sentence case, as the iPhone does', async () => {
    await seed();
    const view = await renderTool();
    const labels = [...view.container.querySelectorAll('.md-row-label')].map(l => l.textContent);
    expect(labels).toContain('Blood pressure');
    expect(labels).not.toContain('Blood Pressure');
    fireEvent.click(row(view, 'Blood pressure'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(page.querySelector('.md-page-title')!.textContent).toBe('Blood pressure');
  });

  it('US-62 AC52: the cholesterol rows and their page say their names in sentence case, as the lab catalogue does', async () => {
    await seed();
    const view = await renderTool();
    const labels = [...view.container.querySelectorAll('.md-row-label')].map(l => l.textContent);
    expect(labels).toEqual(expect.arrayContaining(['LDL cholesterol', 'HDL cholesterol', 'Total cholesterol']));
    expect(labels.filter(l => / Cholesterol/.test(l ?? ''))).toEqual([]);
    fireEvent.click(row(view, 'LDL cholesterol'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(page.querySelector('.md-page-title')!.textContent).toBe('LDL cholesterol');
  });

  it('a reading the wrong way up is refused before it is sent (US-02 AC8)', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Blood pressure'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    fireEvent.change(within(page).getByLabelText('Systolic (top number)'), { target: { value: '80' } });
    fireEvent.change(within(page).getByLabelText('Diastolic (bottom number)'), { target: { value: '90' } });
    const rows = fileRows('systolic_bp').length;
    fireEvent.click(within(page).getByRole('button', { name: 'Add' }));
    expect(within(page).getByRole('alert').textContent).toMatch(/top number/);
    expect(fileRows('systolic_bp')).toHaveLength(rows);
  });

  it('Correct in the history is the grids\' saved-value editor: a FHIR correction', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Weight'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    const old = fileRows('weight').find(r => r.recordedAt.startsWith('2026-10-20'))!;
    fireEvent.click(page.querySelector('.md-history-row .bt-cell-clickable')!);
    const input = page.querySelector<HTMLInputElement>('.md-history-row input')!;
    fireEvent.change(input, { target: { value: '80.5' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(fileRows('weight').find(r => r.correctsId === old.id)).toMatchObject({ value: 80.5, status: 'active' }));
    expect(fileRows('weight').find(r => r.id === old.id)!.status).toBe('entered-in-error');
  });

  it('a lab test\'s page adds through the grid\'s own form, the test fixed; its day rule offers Replace', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Sodium'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(page.querySelector('.md-page-range')!.textContent).toBe('Ref: 135–145');
    fireEvent.click(within(page).getByRole('button', { name: '+ Add a value' }));
    expect(within(page).queryByLabelText('Blood test')).toBeNull();
    fireEvent.change(within(page).getByLabelText('Result'), { target: { value: '141' } });
    fireEvent.change(within(page).getByLabelText('Day of the test'), { target: { value: '2026-10-12' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(page.textContent).toContain('That test already has 139 mmol/L for that date.'));
    expect(within(page).getByRole('button', { name: /^Replace 139 mmol\/L with 141$/ })).toBeTruthy();
  });
});

describe('US-62 AC11: All results as a table', () => {
  // Since US-62 AC22 one table, at Blood tests, holds the vitals and blood-test grids.
  it('the grids stay mounted but hidden under the rows; the button shows them, Show as rows hides them', async () => {
    await seed();
    const view = await renderTool();
    const tables = () => [...view.container.querySelectorAll<HTMLElement>('.md-table')];
    const bloodTests = () => view.container.querySelector<HTMLElement>('[data-topic="bloodTests"]')!;
    expect(tables().length).toBe(1);
    expect(tables()[0].closest('[data-topic="bloodTests"]')).not.toBeNull();
    expect(tables()[0].hidden).toBe(true);
    expect(within(tables()[0]).queryByRole('button', { name: '‹ Show as rows', hidden: true })).toBeTruthy();
    expect(tables()[0].querySelector('.bt-vitals-card')).not.toBeNull();
    expect(tables()[0].querySelector('.bt-timeline')).not.toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
    expect(tables()[0].hidden).toBe(false);
    expect(within(bloodTests()).getAllByRole('button', { name: 'Upload labs' })).toHaveLength(1);
    expect(bloodTests().querySelector('.md-row')).toBeNull();
    // Every result on every date: the seeded LDL days are both columns.
    expect(view.container.querySelectorAll('.md-table .bt-header-row').length).toBeGreaterThan(0);
    expect(within(tables()[0]).getByText('+ Add a blood test')).toBeTruthy();
    fireEvent.click(within(tables()[0]).getByRole('button', { name: '‹ Show as rows' }));
    expect(tables()[0].hidden).toBe(true);
    expect(row(view, 'LDL cholesterol')).toBeTruthy();
  });

  // H79: at 390 px each grid is 397 inner against 334 visible, its date columns 91.
  // Scrolled to the right edge (63), the vitals grid hid most of its first date
  // column under the name column and showed a clipped sliver of it. Where Trend
  // scrolls with the data (a phone), it snaps to whole columns; where Trend is
  // sticky (desktop), it keeps the right edge, so New never slides under Trend.
  // The blood grid lands the same way since 2026-12-13 (US-62 AC11): it opened at its right edge,
  // with a sliver of its newest saved column beside the names.
  // `quick`: the table opens while the grids' own mount scroll is still pending, read once it is over.
  async function openedAt(view: ReturnType<typeof render>, scrollWidth: number, clientWidth: number, quick = false) {
    const wait = () => new Promise(r => setTimeout(r, 600)); // long enough for any scroll at mount to have run
    if (!quick) await wait();
    const scrollers = new Map<string, HTMLElement>();
    for (const sel of ['.bt-vitals-card .bt-timeline-scroll', '.bt-timeline:not(.bt-vitals-card) .bt-timeline-scroll']) {
      const el = view.container.querySelector<HTMLElement>(`.md-table ${sel}`);
      if (!el) continue;
      let left = 0;
      Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scrollWidth });
      Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => clientWidth });
      Object.defineProperty(el, 'scrollLeft', { configurable: true, get: () => left,
        set: (v: number) => { left = Math.min(Math.max(v, 0), scrollWidth - clientWidth); } });
      scrollers.set(sel.startsWith('.bt-vitals') ? 'vitals' : 'blood', el);
    }
    // A header cell's width, on the cells the table draws as it first shows (US-62 AC57).
    const offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true,
      get(this: HTMLElement) { return this.matches('.bt-header-row .bt-cell-value') ? 91 : offsetWidth.get!.call(this); } });
    try {
      fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidth);
    }
    if (quick) await wait();
    return { vitals: scrollers.get('vitals')!.scrollLeft, blood: scrollers.get('blood')?.scrollLeft };
  }

  it('H79, US-62 AC11: at 390 both grids open on whole columns (0); the blood grid opened at its right edge (63)', async () => {
    await seed();
    expect(await openedAt(await renderTool(), 397, 334)).toEqual({ vitals: 0, blood: 0 });
  });

  it('H79, US-62 AC11: with more than a column of overflow (154), both grids scroll whole columns (91)', async () => {
    await seed();
    expect(await openedAt(await renderTool(), 488, 334)).toEqual({ vitals: 91, blood: 91 });
  });

  // The grids mount hidden with My health; nothing of theirs scrolls them on mount, so the table's
  // landing is the only one, however soon after load the table opens. The extra-lab matrix lands
  // itself as its group opens: `AdditionalLabRows.test.tsx`.
  it('US-62 AC11: the table opened at once after load keeps its landing (91, not the right edge 154)', async () => {
    await seed();
    expect(await openedAt(await renderTool(), 488, 334, true)).toEqual({ vitals: 91, blood: 91 });
  });

  it('on a narrower phone both grids stop at the last saved column before New', async () => {
    await seed();
    expect(await openedAt(await renderTool(), 488, 284)).toEqual({ vitals: 91, blood: 91 });
  });

  it('H79: where Trend is sticky (desktop CSS), both grids keep their right edge, so New stays clear of Trend', async () => {
    await seed();
    const view = await renderTool();
    const real = window.getComputedStyle;
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return el.classList.contains('bt-cell-trend') ? { ...style, position: 'sticky' } as CSSStyleDeclaration : style;
    });
    try {
      expect(await openedAt(view, 488, 334)).toEqual({ vitals: 154, blood: 154 });
    } finally { spy.mockRestore(); }
  });

  it('H79: with no saved vitals, the lone New column is a whole column too (320 px: 42 overflow -> 0)', async () => {
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1975, birthMonth: 5, unitSystem: 'si' }, {}, getShownErase());
    await addMeasurement('ldl', 3.4, '2026-10-12T00:00:00.000Z', getShownErase());
    await flushRoadmapStore();
    const view = await renderTool();
    expect(view.container.querySelector('.bt-vitals-card .bt-header-row .bt-cell-draft-date')).not.toBeNull();
    expect(view.container.querySelectorAll('.bt-vitals-card .bt-header-row .bt-cell-date').length).toBe(0);
    expect((await openedAt(view, 306, 264)).vitals).toBe(0);
  });
});
