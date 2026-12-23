// @vitest-environment jsdom
import { setPhone, seed, fileRows, renderTool, row } from './HealthTool.my-data-rows.test-helpers';
import { describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { addMeasurement, correctValue, flushRoadmapStore, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';
import { HealthTool } from './HealthTool';
import { openSettings } from '../testing/settings';
import { placeHalfAlone } from '../testing/health-tool-harness';

describe('US-62 AC12, AC24: About you in Settings on a phone', () => {
  const sectionOrder = (view: ReturnType<typeof render>) =>
    [...view.container.querySelectorAll('.health-input-panel h3:not(.bt-timeline-title)')].map(h => h.textContent!.replace('▸', '').trim())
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
  it('rows first; "All results as a table" shows the grids, without hints or targets', async () => {
    setPhone(false);
    await seed();
    await addMeasurement('ldl', 6.2, '2026-10-21T00:00:00.000Z', getShownErase());
    await addMeasurement('weight', 145, '2026-10-21T00:00:00.000Z', getShownErase());
    await flushRoadmapStore();
    // A first visit fills the device's mirror; the second opens the vitals grid, as a returning visit does.
    await renderTool();
    cleanup();
    const view = await renderTool();
    expect(row(view, 'LDL cholesterol').querySelector('.md-row-value')!.textContent).toBe('6.2 (3.4)');
    expect(row(view, 'Weight')).toBeTruthy();
    const plain = (element: Element) => {
      expect(element.querySelector('[class*="status-"], [class*="grade"], .bt-ref-label, .md-page-target')).toBeNull();
      const labels = [...element.querySelectorAll('[title], [aria-label]')].map(e => e.getAttribute('title') ?? e.getAttribute('aria-label'));
      expect([element.textContent, ...labels].join(' ')).not.toMatch(/optimal|normal|target|high|elevated|urgent|outside|[✓✔]/i);
    };
    const high = row(view, 'LDL cholesterol');
    plain(high);
    fireEvent.click(high);
    const detail = view.container.querySelector<HTMLElement>('.mh-page-host .md-page')!;
    expect(detail.querySelector('.md-history')!.textContent).toContain('6.2');
    plain(detail);
    fireEvent.click(within(detail).getByRole('button', { name: /Back/ }));
    await waitFor(() => expect(view.container.querySelector('.mh-page-host .md-page')).toBeNull());
    const tables = () => [...view.container.querySelectorAll<HTMLElement>('.md-table')];
    expect(tables().length).toBe(1); // one table at Blood tests (US-62 AC22)
    expect(tables().every(t => t.hidden)).toBe(true);
    fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
    expect(tables().every(t => !t.hidden)).toBe(true);
    expect(view.container.querySelector('[data-topic="bloodTests"] .md-row')).toBeNull();
    await waitFor(() => expect(view.container.querySelector('.bt-row[data-metric=ldl] .bt-value-num')).not.toBeNull());
    for (const [metric, value] of [['ldl', '6.2'], ['weight', '145']]) {
      const gridRow = view.container.querySelector(`.bt-row[data-metric="${metric}"]`)!;
      expect([...gridRow.querySelectorAll('.bt-value-num')].some(n => n.textContent?.includes(value))).toBe(true);
      plain(gridRow);
      expect(gridRow.querySelector('.bt-cell-trend svg')).toBeTruthy();
    }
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
    fireEvent.change(within(page(view)).getByLabelText('Result'), { target: { value: '141' } });
    act(() => { history.back(); });
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Leave without saving the value you typed?'));
    expect((within(page(view)).getByLabelText('Result') as HTMLInputElement).value).toBe('141');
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
