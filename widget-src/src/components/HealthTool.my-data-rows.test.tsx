// @vitest-environment jsdom
/**
 * US-62 AC8-AC12, the phone's My data as the person sees the whole widget:
 * one row per value ("target · date", the trend, "81 (74)" over the unit),
 * each opening its value page (chart, history, Add, Correct); the grids one
 * tap away as "All results as a table"; About you low once sex and height are
 * in. Desktop keeps the grids, with the same text (rowTarget is their source too).
 * The saves are read back from the record file itself, so the FHIR rules
 * (never mutate; a correction appends with correctsId and flips the old row)
 * are checked where they live.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, configure, fireEvent, render, waitFor, within } from '@testing-library/react';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { addMeasurement, correctValue, flushRoadmapStore, initRoadmapStore, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';

vi.mock('chart.js', () => {
  class Chart { static register() {} destroy() {} update() {} }
  return { Chart, LineController: {}, LineElement: {}, PointElement: {}, LinearScale: {}, TimeScale: {}, Tooltip: {}, Filler: {} };
});
vi.mock('chartjs-plugin-annotation', () => ({ default: {} }));
vi.mock('chartjs-adapter-date-fns', () => ({}));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({
  ...(await original<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', async original => ({
  ...(await original<typeof import('../lib/chat-api')>()),
  listConversations: () => Promise.resolve(null), getChatGate: () => null,
}));
import { HealthTool } from './HealthTool';
import { trackProductEvent } from '../lib/server-api';
import { openSettings } from '../testing/settings';
import { addPressure, placeHalfAlone, trackLiveRefresh, stopLiveRefresh } from '../testing/health-tool-harness';
import { seedOpenLabValues } from '../testing/seed-record';

// Adversary R7 (2026-11-02): each Add waits on the store's real async save. Under a
// loaded full run that took longer than waitFor's default 1 s, so two AC10 tests
// failed now and then. A wider wait budget; the assertions are unchanged.
configure({ asyncUtilTimeout: 5000 });

let phone = true;

beforeEach(async () => {
  phone = true;
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() { return q.includes('max-width') ? phone : !phone; }, media: q,
    addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
  vi.stubGlobal('scrollTo', vi.fn());
  Element.prototype.scrollIntoView ??= () => {};
  trackLiveRefresh();
  await initRoadmapStore(new LocalStorageAdapter());
});
afterEach(async () => {
  cleanup();
  // jsdom keeps one history for the file: let a pending back land, then start the next test on a plain entry.
  await new Promise(r => setTimeout(r, 20));
  history.replaceState(null, '');
  stopLiveRefresh();
  await flushRoadmapStore();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/** A man of 51, 178 cm: LDL on two days, HbA1c on one, weight and a pressure on two, sodium with its printed range, vitamin D without one. */
async function seed(profile: Record<string, unknown> = { sex: 'male', heightCm: 178, birthYear: 1975, birthMonth: 5 }) {
  await saveChangedMeasurements({ ...profile, unitSystem: 'si' }, {}, getShownErase());
  for (const [metric, value, day] of [
    ['ldl', 2.9, '2026-04-02'], ['ldl', 3.4, '2026-10-12'], ['hba1c', 36, '2026-10-12'],
    ['weight', 84, '2026-09-20'], ['weight', 81, '2026-10-20'],
  ] as const) await addMeasurement(metric, value, `${day}T00:00:00.000Z`, getShownErase());
  // A blood pressure is both numbers in one write (US-02 AC16).
  await addPressure(132, 84, '2026-09-20T00:00:00.000Z');
  await addPressure(126, 80, '2026-10-20T00:00:00.000Z');
  await seedOpenLabValues([
    { metricName: 'sodium', value: 139, unit: 'mmol/L', referenceLow: 135, referenceHigh: 145, recordedAt: '2026-10-12T00:00:00.000Z', source: 'manual' },
    { metricName: 'vitamin_d', value: 72, unit: 'nmol/L', recordedAt: '2026-10-12T00:00:00.000Z', source: 'manual' },
  ]);
  await flushRoadmapStore();
}

/** The record's own rows, as stored: a blood test is a core lab row (US-66), read as the measurement it was. */
function fileRows(metric: string) {
  const file = JSON.parse(localStorage.getItem('health_roadmap_file_v2')!);
  return (toOldShape(file).measurements as Array<{ id: string; metricType: string; value: number; recordedAt: string; status: string; correctsId: string | null }>)
    .filter(r => r.metricType === metric);
}

async function renderTool() {
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector(phone ? '.md-row' : '.bt-timeline-title')).not.toBeNull());
  return view;
}
const row = (view: ReturnType<typeof render>, name: string) =>
  [...view.container.querySelectorAll<HTMLButtonElement>('.md-row')].find(b => b.querySelector('.md-row-label')?.textContent === name)!;

describe('US-62 AC8: one row per value on a phone', () => {
  it('name over "target · date"; the latest value with the previous in brackets over its unit; heard as "3.4, previous 2.9"', async () => {
    await seed();
    const view = await renderTool();
    const ldl = row(view, 'LDL cholesterol');
    expect(ldl.querySelector('.md-row-meta')!.textContent).toBe('Optimal <1.4 · Oct 2026');
    expect(ldl.querySelector('.md-row-value')!.textContent).toBe('3.4 (2.9)');
    expect(ldl.querySelector('.md-row-value')!.getAttribute('aria-hidden')).toBe('true');
    expect(ldl.querySelector('.hr-sr-only')!.textContent).toBe('3.4, above optimal, previous 2.9');
    expect(ldl.querySelector('.md-row-unit')!.textContent).toBe('mmol/L');
    expect(ldl.querySelector('svg.md-row-trend path')).not.toBeNull();
    // Graded as the grid grades it, in a class the breadcrumb scrub drops.
    expect(ldl.querySelector('.md-row-latest')!.className).toContain('md-status-warn');

    const bp = row(view, 'Blood pressure');
    expect(bp.querySelector('.md-row-value')!.textContent).toBe('126/80 (132/84)');
    expect(bp.querySelector('.md-row-meta')!.textContent).toBe('Target <120/80 · Oct 2026');
    // Weight's line is the plan's BMI (US-62 AC21); its ideal weight sits on its page.
    expect(row(view, 'Weight').querySelector('.md-row-meta')!.textContent).toMatch(/^BMI \d+(\.\d)? · Oct 2026$/);
    expect(row(view, 'Sodium').querySelector('.md-row-meta')!.textContent).toBe('Ref 135–145 · Oct 2026');
  });

  it('a first result shows the value alone; a test with no target shows the date alone; a test with no value says Add', async () => {
    await seed();
    const view = await renderTool();
    const hba1c = row(view, 'HbA1c');
    expect(hba1c.querySelector('.md-row-value')!.textContent).toBe('36');
    // A grade is said only off target, so no word contradicts the printed one.
    expect(hba1c.querySelector('.hr-sr-only')!.textContent).toBe('36');
    expect(hba1c.querySelector('svg.md-row-trend')).toBeNull();
    expect(row(view, 'Vitamin D (25-OH)').querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    const apob = row(view, 'ApoB');
    expect(apob.querySelector('.md-row-add')!.textContent).toBe('Add');
    expect(apob.querySelector('.md-row-meta')!.textContent).toBe('Optimal <0.50 g/L');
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

  it('a known minor: no adult targets on the rows, the waist target stays (US-07 AC6)', async () => {
    const year = new Date().getFullYear() - 12;
    await seed({ sex: 'male', heightCm: 150, birthYear: year, birthMonth: 1 });
    await addMeasurement('waist', 70, '2026-10-20T00:00:00.000Z', getShownErase());
    await flushRoadmapStore();
    const view = await renderTool();
    expect(row(view, 'LDL cholesterol').querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    // The BMI's value, as a minor's tile keeps it; no adult target (US-07 AC6).
    expect(row(view, 'Weight').querySelector('.md-row-meta')!.textContent).toMatch(/^BMI \d+(\.\d)? · Oct 2026$/);
    expect(row(view, 'Blood pressure').querySelector('.md-row-meta')!.textContent).toBe('Oct 2026');
    // The waist leads as its ratio to the height (US-62 AC21), its target the plan's line.
    expect(row(view, 'Waist-to-height').querySelector('.md-row-meta')!.textContent).toBe('Normal <0.5 · Oct 2026');
  });
});

describe('US-62 AC15: the iPhone\'s symbols', () => {
  it('each section title carries its tinted symbol, and each plan card its category square, hidden from screen readers', async () => {
    await seed();
    const view = await renderTool();
    const panel = view.container.querySelector<HTMLElement>('.health-input-panel')!;
    const symbols = [['Weight & blood sugar', 'scale'], ['Blood pressure', 'heart'], ['Cholesterol', 'drop'], ['Blood tests', 'drop'], ['Supplements', 'leaf'], [/^About you/, 'person']] as const;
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
  it('a tap opens it: the target, the chart, the history newest first; Back returns to the rows', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    const page = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(within(page).getByRole('heading', { name: 'LDL cholesterol' })).toBeTruthy();
    expect(page.querySelector('.md-page-target')!.textContent).toBe('Optimal: <1.4 mmol/L');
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
    phone = onPhone;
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
    expect(page.querySelector('.md-page-target')!.textContent).toBe('Ref: 135–145');
    fireEvent.click(within(page).getByRole('button', { name: '+ Add a value' }));
    expect(within(page).queryByLabelText('Test')).toBeNull();
    fireEvent.change(within(page).getByLabelText('Value'), { target: { value: '141' } });
    fireEvent.change(within(page).getByLabelText('Date'), { target: { value: '2026-10-12' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Save' }));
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

describe('US-62 AC12, AC24: About you in Settings on a phone', () => {
  const sectionOrder = (view: ReturnType<typeof render>) =>
    [...view.container.querySelectorAll('.health-input-panel h3')].map(h => h.textContent!.replace('▸', '').trim())
      .filter(t => ['Blood tests', 'Supplements', 'About you', 'Starting info'].includes(t));

  it('with the onboarding done, About you follows the iPhone: in Settings, not on the page', async () => {
    await seed();
    const view = await renderTool();
    expect(sectionOrder(view)).toEqual(['Blood tests', 'Supplements']);
    openSettings(view.container);
    expect(view.container.querySelector('.mh-settings .md-about-you')).not.toBeNull();
  });

  it('while sex or height is missing, it stays first, as Starting Info, so a new user can start', async () => {
    await seed({ birthYear: 1975, birthMonth: 5 });
    const view = render(<HealthTool />);
    await waitFor(() => expect(view.container.querySelector('.health-section-title')).not.toBeNull());
    expect(sectionOrder(view)[0]).toBe('Starting info');
    expect(sectionOrder(view)).not.toContain('About you');
  });
});

// W1-3 pin: before H71 a latch read the device's mirror (MIRROR_KEY) at mount and showed the first-time
// vitals card unless the mirror held a vitals row. Every mirror state now opens the same rows.
describe('US-62 AC8 (W1-3): the vitals rows show whatever the device mirror held at mount', () => {
  const rowsOf = (view: ReturnType<typeof render>, topic: string) => [...view.container.querySelectorAll(`[data-topic="${topic}"] .md-row`)]
    .map(r => r.querySelector('.md-row-label')?.textContent);
  it.each([
    ['no mirror (a fresh browser)', false, 1],
    ['a mirror with no vitals row', false, 2],
    ['a mirror with vitals rows', true, 2],
  ] as const)('%s: Waist and Blood Pressure are rows, never first-time fields', async (_, vitals, visits) => {
    if (vitals) await seed();
    else {
      await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1975, birthMonth: 5, unitSystem: 'si' }, {}, getShownErase());
      await addMeasurement('ldl', 3.0, '2026-09-01T00:00:00.000Z', getShownErase());
      await flushRoadmapStore();
    }
    for (let i = 1; i < visits; i++) { await renderTool(); cleanup(); }
    const mirror = localStorage.getItem('health_roadmap_data');
    expect(mirror === null).toBe(visits === 1);
    if (mirror) expect(JSON.parse(mirror).previousMeasurements.some((m: { metricType: string }) => m.metricType === 'weight')).toBe(vitals);
    const view = await renderTool();
    expect(rowsOf(view, 'weight')).toContain('Waist');
    expect(rowsOf(view, 'bloodPressure')).toContain('Blood pressure');
    expect(view.container.querySelector('#waistCm, #systolicBp, #diastolicBp')).toBeNull();
  });
});

describe('US-62 AC9, AC11 (Brad 2026-11-02): desktop shows the rows too, the grids one click away with the same text', () => {
  it('rows first; "All results as a table" shows the grids, whose hints and targets read exactly as before rowTarget', async () => {
    phone = false;
    await seed();
    // A first visit fills the device's mirror; the second opens the vitals grid, as a returning visit does.
    await renderTool();
    cleanup();
    const view = await renderTool();
    expect(row(view, 'LDL cholesterol').querySelector('.md-row-value')!.textContent).toBe('3.4 (2.9)');
    expect(row(view, 'Weight')).toBeTruthy();
    const tables = () => [...view.container.querySelectorAll<HTMLElement>('.md-table')];
    expect(tables().length).toBe(1); // one table at Blood tests (US-62 AC22)
    expect(tables().every(t => t.hidden)).toBe(true);
    fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
    expect(tables().every(t => !t.hidden)).toBe(true);
    expect(view.container.querySelector('[data-topic="bloodTests"] .md-row')).toBeNull();
    await waitFor(() => expect(view.container.querySelector('.bt-row[data-metric] ~ .bt-row, .bt-timeline .bt-ref-label')).not.toBeNull());
    const refs = (selector: string) => [...view.container.querySelectorAll(`${selector} .bt-ref-label`)].map(e => e.textContent);
    expect(refs('.bt-timeline:not(.alr-matrix)').filter(t => t !== 'Units vary between reports')).toEqual(expect.arrayContaining([
      'Normal: <39 mmol/mol', 'Normal: 60–110 µmol/L', 'Optimal: <0.50 g/L', 'Optimal: <1.4 mmol/L',
      'Optimal: <3.5 mmol/L', 'Optimal: >1.0 mmol/L', 'Normal: <1.7 mmol/L', 'Normal: <75 nmol/L',
      'Target: <120/80 mmHg', 'Target: <89 cm',
    ]));
    expect(refs('.bt-timeline:not(.alr-matrix)').some(t => /^Target: \d+\.\d kg$/.test(t!))).toBe(true);
  });
});


/** Another writer's row lands in the store and the page re-reads it, as a sync or the connector does. */
async function remoteWrite(write: () => Promise<unknown>) {
  await write();
  await flushRoadmapStore();
  window.dispatchEvent(new Event('hr:remote-changed'));
}
const page = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;

describe('US-62 AC10 review fixes: what Add expects is frozen when entry begins (US-03 AC8)', () => {
  it('an empty day another device fills while a value is typed: refused, nothing written, its value untouched', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(page(view).querySelector('input[type="date"]')!, { target: { value: '2026-10-30' } });
    fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '2.2' } });
    await remoteWrite(() => addMeasurement('ldl', 5.0, '2026-10-30T00:00:00.000Z', getShownErase()));
    await waitFor(() => expect(page(view).querySelector('.md-history')!.textContent).toContain('5.0'));
    fireEvent.click(within(page(view)).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(within(page(view)).getByRole('alert').textContent).toBe('This value changed on another device, so your edit was not saved.'));
    await flushRoadmapStore();
    const remote = fileRows('ldl').find(r => r.recordedAt.startsWith('2026-10-30'))!;
    expect(fileRows('ldl').filter(r => r.recordedAt.startsWith('2026-10-30')).map(r => [r.value, r.status, r.correctsId]))
      .toEqual([[5.0, 'active', null]]);
    // The form now names what is there: the next press is a deliberate correction of it.
    expect(page(view).querySelector('.md-add-note')!.textContent).toBe('This day has 5.0 mmol/L already. Saving corrects it.');
    fireEvent.click(within(page(view)).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(fileRows('ldl').find(r => r.correctsId === remote.id)).toMatchObject({ value: 2.2, status: 'active' }));
    expect(fileRows('ldl').find(r => r.id === remote.id)!.status).toBe('entered-in-error');
  });

  it('US-62 AC10d: a day another device filled that the page has not read yet: the refusal names it, and the next press corrects it', async () => {
    // Force the order where the re-read is not yet drawn when the save answers: jsdom keeps the click
    // as `window.event` through the save's awaits, which would let React draw it first.
    const own = Object.getOwnPropertyDescriptor(window, 'event');
    Object.defineProperty(window, 'event', { get: () => undefined, configurable: true });
    try {
      await seed();
      const view = await renderTool();
      fireEvent.click(row(view, 'LDL cholesterol'));
      fireEvent.change(page(view).querySelector('input[type="date"]')!, { target: { value: '2026-10-30' } });
      fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '2.2' } });
      await addMeasurement('ldl', 5.0, '2026-10-30T00:00:00.000Z', getShownErase()); // no re-read: the page does not show it
      await flushRoadmapStore();
      fireEvent.click(within(page(view)).getByRole('button', { name: 'Add' }));
      await waitFor(() => expect(within(page(view)).getByRole('alert').textContent).toBe('This value changed on another device, so your edit was not saved.'));
      await waitFor(() => expect(page(view).querySelector('.md-add-note')?.textContent).toBe('This day has 5.0 mmol/L already. Saving corrects it.'));
      const remote = fileRows('ldl').find(r => r.recordedAt.startsWith('2026-10-30'))!;
      fireEvent.click(within(page(view)).getByRole('button', { name: 'Save correction' }));
      await waitFor(() => expect(fileRows('ldl').find(r => r.correctsId === remote.id)).toMatchObject({ value: 2.2, status: 'active' }));
      expect(fileRows('ldl').find(r => r.id === remote.id)!.status).toBe('entered-in-error');
    } finally {
      if (own) Object.defineProperty(window, 'event', own); else delete (window as { event?: unknown }).event;
    }
  });

  it('US-62 AC10d: the same day, with jsdom drawing the re-read before the save answers: the refusal still names it', async () => {
    // The other draw order: jsdom keeps the click as `window.event`, so React draws the re-read first.
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(page(view).querySelector('input[type="date"]')!, { target: { value: '2026-10-30' } });
    fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '2.2' } });
    await addMeasurement('ldl', 5.0, '2026-10-30T00:00:00.000Z', getShownErase()); // no re-read: the page does not show it
    await flushRoadmapStore();
    fireEvent.click(within(page(view)).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(within(page(view)).getByRole('alert').textContent).toBe('This value changed on another device, so your edit was not saved.'));
    await waitFor(() => expect(page(view).querySelector('.md-add-note')?.textContent).toBe('This day has 5.0 mmol/L already. Saving corrects it.'));
    const remote = fileRows('ldl').find(r => r.recordedAt.startsWith('2026-10-30'))!;
    fireEvent.click(within(page(view)).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(fileRows('ldl').find(r => r.correctsId === remote.id)).toMatchObject({ value: 2.2, status: 'active' }));
    expect(fileRows('ldl').find(r => r.id === remote.id)!.status).toBe('entered-in-error');
  });

  it('a held day corrected on another device while a correction is typed: refused, only the other device\'s correction stands', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(page(view).querySelector('input[type="date"]')!, { target: { value: '2026-10-12' } });
    fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '3.1' } });
    const old = fileRows('ldl').find(r => r.recordedAt.startsWith('2026-10-12'))!;
    await remoteWrite(() => correctValue(old.id, 3.6, getShownErase()));
    await waitFor(() => expect(page(view).querySelector('.md-history')!.textContent).toContain('3.6'));
    fireEvent.click(within(page(view)).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(within(page(view)).getByRole('alert').textContent).toMatch(/changed on another device/));
    await flushRoadmapStore();
    expect(fileRows('ldl').filter(r => r.recordedAt.startsWith('2026-10-12') && r.status === 'active').map(r => r.value)).toEqual([3.6]);
    expect(fileRows('ldl').some(r => r.value === 3.1)).toBe(false);
  });

  it('a blood pressure on an empty day, its systolic filled elsewhere while typed: refused, nothing written', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Blood pressure'));
    fireEvent.change(page(view).querySelector('input[type="date"]')!, { target: { value: '2026-10-29' } });
    fireEvent.change(within(page(view)).getByLabelText('Systolic (top number)'), { target: { value: '124' } });
    fireEvent.change(within(page(view)).getByLabelText('Diastolic (bottom number)'), { target: { value: '78' } });
    // An older app on another device (today's writers save both numbers, US-02 AC16).
    await remoteWrite(() => placeHalfAlone('systolic_bp', 140, '2026-10-29T00:00:00.000Z'));
    await waitFor(() => expect(fileRows('systolic_bp').some(r => r.recordedAt.startsWith('2026-10-29'))).toBe(true));
    await new Promise(r => setTimeout(r, 50));
    fireEvent.click(page(view).querySelector('.md-add-save')!);
    await waitFor(() => expect(within(page(view)).getByRole('alert').textContent).toMatch(/changed on another device/));
    await flushRoadmapStore();
    expect(fileRows('systolic_bp').filter(r => r.recordedAt.startsWith('2026-10-29')).map(r => [r.value, r.status])).toEqual([[140, 'active']]);
    expect(fileRows('diastolic_bp').filter(r => r.recordedAt.startsWith('2026-10-29'))).toEqual([]);
  });

  it('the same number again on a held day writes nothing and says "No change."', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(page(view).querySelector('input[type="date"]')!, { target: { value: '2026-10-12' } });
    fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '3.40' } });
    const before = JSON.stringify(fileRows('ldl'));
    fireEvent.click(within(page(view)).getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(page(view).querySelector('.md-page-messages')!.textContent).toBe('No change.'));
    await flushRoadmapStore();
    expect(JSON.stringify(fileRows('ldl'))).toBe(before);
  });
});

describe('US-62 AC10 review fixes: unit and erase', () => {
  it('Lp(a)\'s unit changing under typed text clears it and says so; nothing saves in the new unit (US-05 AC2)', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Lp(a)'));
    fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '50' } });
    // The unit chosen elsewhere: the grid's control, which writes the record's choice.
    const control = [...view.container.querySelectorAll<HTMLButtonElement>('.md-table button')].find(b => b.textContent === 'mg/dL')!;
    fireEvent.click(control);
    await waitFor(() => expect(within(page(view)).getByRole('alert').textContent).toBe('The unit changed, so your value was not saved. Type it again in the new unit.'));
    expect((within(page(view)).getByLabelText(/Value/) as HTMLInputElement).value).toBe('');
    expect(fileRows('lpa')).toHaveLength(0);
  });

  it('an erase while a value page holds typed text closes the page and drops it', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '2.2' } });
    act(() => { window.dispatchEvent(new Event('hr:drafts-cleared')); });
    await waitFor(() => expect(view.container.querySelector('.mh-page-host .md-page')).toBeNull());
    expect(fileRows('ldl').some(r => r.value === 2.2)).toBe(false);
  });
});

describe('US-62 AC10 review fixes: the back gesture', () => {
  it('a page is a history entry: back closes it, and "‹ My data" goes back', async () => {
    await seed();
    const view = await renderTool();
    const push = vi.spyOn(history, 'pushState');
    fireEvent.click(row(view, 'LDL cholesterol'));
    expect(history.state?.hrValuePage).toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][2]).toBeUndefined(); // no URL change for analytics to see
    act(() => { history.back(); });
    await waitFor(() => expect(view.container.querySelector('.mh-page-host .md-page')).toBeNull());
    fireEvent.click(row(view, 'HbA1c'));
    fireEvent.click(within(page(view)).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(view.container.querySelector('.mh-page-host .md-page')).toBeNull());
    expect(history.state?.hrValuePage).toBeFalsy();
  });

  it('typed input is never dropped silently: declining stays on the page, accepting leaves', async () => {
    await seed();
    const view = await renderTool();
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(within(page(view)).getByLabelText(/Value/), { target: { value: '2.2' } });
    act(() => { history.back(); });
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Leave without saving the value you typed?'));
    expect((within(page(view)).getByLabelText(/Value/) as HTMLInputElement).value).toBe('2.2');
    await waitFor(() => expect(history.state?.hrValuePage).toBe(true));
    confirm.mockReturnValue(true);
    fireEvent.click(within(page(view)).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(view.container.querySelector('.mh-page-host .md-page')).toBeNull());
  });
});

describe('US-62 AC11 review fix: unsaved grid values under the rows', () => {
  it('a value typed in the hidden grid shows a cue on its card that opens the table', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
    const draft = view.container.querySelector<HTMLInputElement>('.md-table .bt-timeline:not(.alr-matrix) .bt-row[data-metric="ldl"] input')!;
    fireEvent.focus(draft);
    fireEvent.change(draft, { target: { value: '2.6' } });
    fireEvent.click(within(view.container.querySelectorAll<HTMLElement>('.md-table')[0]).getByRole('button', { name: '‹ Show as rows' }));
    const cue = await waitFor(() => view.getByRole('button', { name: 'Unsaved values: review' }));
    fireEvent.click(cue);
    expect([...view.container.querySelectorAll<HTMLElement>('.md-table')].every(t => !t.hidden)).toBe(true);
  });
});

describe('US-62 AC11 review re-check: the cue reports what each grid keeps', () => {
  it('a value the grid cannot save (out of range) still shows the cue', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
    const draft = view.container.querySelector<HTMLInputElement>('.md-table .bt-timeline:not(.alr-matrix) .bt-row[data-metric="ldl"] input')!;
    fireEvent.focus(draft);
    fireEvent.change(draft, { target: { value: '999' } });
    fireEvent.click(within(view.container.querySelectorAll<HTMLElement>('.md-table')[0]).getByRole('button', { name: '‹ Show as rows' }));
    expect(await waitFor(() => view.getByRole('button', { name: 'Unsaved values: review' }))).toBeTruthy();
  });

  it('a draft restored from the device shows the cue as the page opens', async () => {
    await seed();
    localStorage.setItem('health_roadmap_bt_timeline_draft', JSON.stringify({ draft: { values: { ldl: '2.6' } }, backfills: {}, meta: {} }));
    const view = await renderTool();
    expect(await waitFor(() => view.getByRole('button', { name: 'Unsaved values: review' }))).toBeTruthy();
  });
});

describe('US-62 AC10 review re-check: a lab page\'s typed value', () => {
  it('Back with a typed lab value asks first; declining keeps it', async () => {
    await seed();
    const view = await renderTool();
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(row(view, 'Sodium'));
    fireEvent.click(within(page(view)).getByRole('button', { name: '+ Add a value' }));
    fireEvent.change(within(page(view)).getByLabelText('Value'), { target: { value: '141' } });
    act(() => { history.back(); });
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Leave without saving the value you typed?'));
    expect((within(page(view)).getByLabelText('Value') as HTMLInputElement).value).toBe('141');
  });
});

describe('US-62 AC10 review re-check: Back on another tab', () => {
  it('a page left open on My health does not answer Back while Chat shows', async () => {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.click(view.getByRole('tab', { name: 'Chat' }));
    act(() => { history.back(); });
    await new Promise(r => setTimeout(r, 30));
    expect(view.container.querySelector('.mh-page-host .md-page')).not.toBeNull();
  });
});

// Codex R2 (H71): with the first-time box gone, the Blood Pressure page's form is where a pressure is typed
// first, and its systolic never moved on. It now follows the grid's pressure cell (bpSysAdvance, useAutoAdvance).
describe('US-02 AC6, AC6c: the Blood Pressure page\'s systolic moves on to the diastolic', () => {
  async function systolic() {
    await seed();
    const view = await renderTool();
    fireEvent.click(row(view, 'Blood pressure'));
    const page = await waitFor(() => { const p = view.container.querySelector<HTMLElement>('.mh-page-host .md-page'); expect(p).not.toBeNull(); return p!; });
    const sys = within(page).getByLabelText('Systolic (top number)');
    act(() => sys.focus());
    return { sys, dia: within(page).getByLabelText('Diastolic (bottom number)') };
  }
  const pause = () => act(async () => { await new Promise(r => setTimeout(r, 900)); });

  it('"120" moves at once', async () => {
    const { sys, dia } = await systolic();
    fireEvent.change(sys, { target: { value: '120' } });
    expect(document.activeElement).toBe(dia);
  });

  // Real-timer pin (test audit W01): keep this test off fake timers; it is the one place the 800 ms auto-advance must fire on its own.
  it('"75" moves after the pause', async () => {
    const { sys, dia } = await systolic();
    fireEvent.change(sys, { target: { value: '75' } });
    expect(document.activeElement).toBe(sys);
    await pause();
    expect(document.activeElement).toBe(dia);
  });

  it('"75" edited to "7" during the pause cancels it: no move', async () => {
    const { sys } = await systolic();
    fireEvent.change(sys, { target: { value: '75' } });
    fireEvent.change(sys, { target: { value: '7' } });
    await pause();
    expect(document.activeElement).toBe(sys);
  });
});
