// @vitest-environment jsdom
import { DAY, RECORDS, show, rowNamed } from './HealthTool.my-health.test-helpers';
import { describe, it, expect, vi } from 'vitest';
import { act, render, waitFor, fireEvent, within, type RenderResult } from '@testing-library/react';
import { addMeasurement, deleteUserData, flushRoadmapStore, recordScreen, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';
import { recordOnDisk, seedGuest } from '../testing/health-tool-harness';
import { deleteButton, openSettings } from '../testing/settings';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';
import { HealthTool } from './HealthTool';
import { seedOpenDocuments } from '../testing/seed-record';

describe('US-62 AC24: a guest\'s storage card, at the foot and in Settings', () => {
  it('shows at the foot of My health for a record on this device; in Settings when they open, one at a time', async () => {
    await RECORDS['a known minor']();
    await flushRoadmapStore();
    const storage = ({ hasData }: { hasData: boolean }) => <div className="hr-sync">Keep my record in Dropbox or Google Drive {String(hasData)}</div>;
    const view = render(<HealthTool syncControl={storage}/>);
    await waitFor(() => expect(view.container.querySelector('.mh-sections')).not.toBeNull());
    const cards = () => [...view.container.querySelectorAll('.hr-sync')];
    expect(cards()).toHaveLength(1);
    expect(cards()[0].closest('.mh-foot-storage')).not.toBeNull();
    expect(view.container.querySelector('.mh-sections')!.compareDocumentPosition(cards()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    openSettings(view.container);
    expect(cards()).toHaveLength(1); // one picker on the page
    expect(cards()[0].closest('.mh-settings')).not.toBeNull();
  });
});

describe('US-62 AC24: Settings behind the person button', () => {
  it('holds About you, units, the record and Delete all my data; Done closes them and the focus returns to the button', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const person = view.getByRole('button', { name: 'Settings' });
    expect(view.container.querySelector('.about-card')).toBeNull(); // not on the page
    fireEvent.click(person);
    const sheet = view.container.querySelector<HTMLElement>('.mh-settings')!;
    expect(within(sheet).getByRole('heading', { name: 'Settings' })).toBe(document.activeElement);
    expect(within(sheet).getByRole('heading', { name: /About you/ })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: /Switch units/ })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Delete all my data' })).toBeTruthy();
    expect(view.container.querySelector('.health-input-panel')!.className).toContain('md-page-open');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(view.container.querySelector('.mh-settings')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'Settings' })));
  });

  it('Escape inside them closes them; Escape elsewhere, or with another dialog open, does not', async () => {
    const view = await show(RECORDS['a known minor']);
    openSettings(view.container);
    const sheet = view.container.querySelector<HTMLElement>('.mh-settings')!;
    fireEvent.keyDown(document.body, { key: 'Escape' }); // focus outside the sheet
    expect(view.container.querySelector('.mh-settings')).not.toBeNull();
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.setAttribute('open', '');
    fireEvent.keyDown(within(sheet).getByRole('button', { name: 'Done' }), { key: 'Escape' });
    expect(view.container.querySelector('.mh-settings')).not.toBeNull();
    dialog.remove();
    // A dialog drawn as a div (the alcohol question's) counts too: its Escape is its own.
    const popup = document.body.appendChild(document.createElement('div'));
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'true');
    fireEvent.keyDown(within(sheet).getByRole('button', { name: 'Done' }), { key: 'Escape' });
    expect(view.container.querySelector('.mh-settings')).not.toBeNull();
    popup.remove();
    fireEvent.keyDown(within(sheet).getByRole('button', { name: 'Done' }), { key: 'Escape' });
    expect(view.container.querySelector('.mh-settings')).toBeNull();
  });
});

describe('US-62 AC10: typed, unsaved Add input is never dropped silently', () => {
  const valueInput = (view: RenderResult) => within(view.container.querySelector<HTMLElement>('.md-page:not(.mh-settings)')!).getByLabelText(/Value/) as HTMLInputElement;

  it('Settings opened over a value page keep its typing; Done brings it back', async () => {
    const view = await show(RECORDS['a low lab eGFR']);
    fireEvent.click(rowNamed(view, '[data-topic="bloodTests"]', 'Creatinine')!);
    fireEvent.change(valueInput(view), { target: { value: '101' } });
    openSettings(view.container);
    const sheet = view.container.querySelector<HTMLElement>('.mh-settings')!;
    // The value page is out of sight behind Settings, not gone.
    expect(view.container.querySelector('.md-page:not(.mh-settings)')!.closest('[hidden]')).not.toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(valueInput(view).value).toBe('101');
    expect(view.container.querySelector('.md-page:not(.mh-settings)')!.closest('[hidden]')).toBeNull();
  });

  it('Back with Settings over a value page closes Settings; the page shows with its typing, nothing asked', async () => {
    const view = await show(RECORDS['a low lab eGFR']);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(rowNamed(view, '[data-topic="bloodTests"]', 'Creatinine')!);
    fireEvent.change(valueInput(view), { target: { value: '101' } });
    openSettings(view.container);
    act(() => { history.back(); });
    await waitFor(() => expect(view.container.querySelector('.mh-settings')).toBeNull());
    expect(confirm).not.toHaveBeenCalled();
    expect(valueInput(view).value).toBe('101');
    expect(view.container.querySelector('.md-page:not(.mh-settings)')!.closest('[hidden]')).toBeNull();
    await waitFor(() => expect(history.state?.hrValuePage).toBe(true)); // the page keeps its entry
    await waitFor(() => expect(document.activeElement).toBe(view.getByRole('button', { name: 'Settings' })));
  });

  it('the creatinine page\'s link to the lab eGFR asks first; declined, the page and its typing stay', async () => {
    const view = await show(RECORDS['a low lab eGFR']);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(rowNamed(view, '[data-topic="bloodTests"]', 'Creatinine')!);
    fireEvent.change(valueInput(view), { target: { value: '101' } });
    fireEvent.click(view.getByRole('button', { name: 'Lab eGFR results' }));
    expect(confirm).toHaveBeenCalledWith('Leave without saving the value you typed?');
    expect(view.container.querySelector('.md-page-title')!.textContent).toBe('Creatinine');
    expect(valueInput(view).value).toBe('101');
    confirm.mockReturnValue(true);
    fireEvent.click(view.getByRole('button', { name: 'Lab eGFR results' }));
    expect(view.container.querySelector('.md-page-title')!.textContent).not.toBe('Creatinine');
  });

  it.each([['Creatinine', 'Lab eGFR results'], ['eGFR', 'Creatinine']])('US-14 AC15 Back from a page reached by a link on the %s page returns to the row', async (row, link) => {
    const view = await show(RECORDS['a low lab eGFR']);
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 900);
    const opener = rowNamed(view, '[data-topic="bloodTests"]', row)!;
    fireEvent.click(opener);
    vi.stubGlobal('scrollY', 0);
    (document.activeElement as HTMLElement).blur(); // Safari's click on the link leaves the focus on the page
    fireEvent.click(view.getByRole('button', { name: link }));
    act(() => { history.back(); });
    await waitFor(() => expect(view.container.querySelector('.md-page')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 900, behavior: 'instant' });
  });
});

describe('US-62 AC25, AC26: the onboarding first, the foot last', () => {
  it('until the onboarding is done, the form and the plan\'s tiles show, and no topic', async () => {
    await seedGuest({ heightCm: 172, unitSystem: 'si' }, [['weight', 80]], [], DAY);
    const view = render(<HealthTool />);
    await waitFor(() => expect(view.container.querySelector('.quick-stats .stat-card')).not.toBeNull());
    expect(view.container.querySelector('.about-card')).not.toBeNull();
    expect(view.container.querySelector('.mh-sections')).toBeNull();
    expect(view.container.querySelector('.mh-banner')).toBeNull();
  });

  it('AC30d: the PDF box sits above the pills, out of the foot', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const pdf = view.container.querySelector('.mh-topics > .mh-pdf')!;
    expect(pdf.textContent).toMatch(/PDF/);
    expect(pdf.nextElementSibling!.classList.contains('mh-pills')).toBe(true);
    expect(view.container.querySelector('.mh-foot .mh-pdf, .mh-foot .email-capture, .mh-foot .report-actions')).toBeNull();
  });

  it('the foot: the disclaimer, Supercharge and the privacy link, after the topics', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const foot = view.container.querySelector('.mh-foot')!;
    expect(view.container.querySelector('.mh-sections')!.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(foot.querySelector('.health-disclaimer')).not.toBeNull();
    expect(foot.textContent).toContain('Supercharge this tool');
    expect(foot.querySelector('.privacy-notice-link')).not.toBeNull();
  });
});

describe('US-62 AC28: Save as PDF prints the plan as it always has', () => {
  it('prints record measures, reasons and sources independently of open controls', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const written: string[] = [];
    vi.spyOn(window, 'open').mockImplementation(() => ({ document: { write: (h: string) => written.push(h), close() {} }, print() {} }) as unknown as Window);
    // A reason opened on a card, independent of printing.
    const card = [...view.container.querySelectorAll('.mh-card')].find(c => c.querySelector('.suggestion-sources'))!;

    fireEvent.click(card.querySelector('.suggestion-head')!);
    expect(card.querySelector('.evidence-reason')!.textContent).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Save as PDF' }));
    await waitFor(() => expect(written).toHaveLength(1));
    const doc = new DOMParser().parseFromString(written[0], 'text/html');
    expect(doc.querySelector('h1')?.textContent).toBe('Your plan to discuss with your doctor');
    const plan = recordScreen(new Date(), {})!.plan;
    if (!('sections' in plan)) throw Error('No record plan');
    expect(plan.tiles.length).toBeGreaterThan(0);
    for (const tile of plan.tiles) expect(doc.querySelector('table')?.textContent).toContain(tile.label);
    const articles = [...doc.querySelectorAll('article')];
    for (const item of plan.sections.flatMap(s => s.cards.flatMap(c => c.suggestions))) {
      const printed = articles.find(a => a.querySelector(':scope > :is(h2,h3,h4)')?.textContent === item.title);
      expect(printed?.textContent).toContain(item.description);
      if (item.reason) expect(printed?.textContent).toContain(item.reason);
      expect([...printed!.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(item.references?.map(r => r.url) ?? []);
    }
    expect(doc.querySelector('.disclaimer')!.textContent).toMatch(/^Disclaimer: This tool is for educational purposes only/);
    expect(doc.querySelector('.privacy-notice-link a')!.getAttribute('href')).toBe('https://drstanfield.com/pages/connector-privacy');
    expect(doc.querySelectorAll('button, input, select, textarea, .hr-guide-card, .feedback-form, .reminders-section')).toHaveLength(0);
  });
});

describe('US-25 AC30: the plan disclaimer names Dr Brad\'s views, on the page and in its PDF', () => {
  const words = 'Disclaimer: This tool is for educational purposes only and is not a substitute for professional medical advice. '
    + 'Always consult with your healthcare provider before making any health decisions. '
    + "Suggestions are based on published guidelines and Dr Brad's views, and may not apply to your individual situation.";

  it('the foot and the printed plan show the approved words', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    expect(view.container.querySelector('.mh-foot .health-disclaimer')!.textContent).toBe(words);
    const written: string[] = [];
    vi.spyOn(window, 'open').mockImplementation(() => ({ document: { write: (h: string) => written.push(h), close() {} }, print() {} }) as unknown as Window);
    fireEvent.click(view.getByRole('button', { name: 'Save as PDF' }));
    await waitFor(() => expect(written).toHaveLength(1));
    const doc = new DOMParser().parseFromString(written[0], 'text/html');
    expect(doc.querySelector('.disclaimer')!.textContent).toBe(words);
  });
});

// US-09 AC19, US-62 AC28: the erase HealthTool shows reaches the plan. The
// ResultsPanel tests make up their own erase id, so only a whole-page test
// fails if HealthTool stops handing usePlanView its shownErase.
describe('US-09 AC19, US-62 AC28: any erase the screen shows closes the reasons opened on screen', () => {
  const record = { sex: 'male' as const, heightCm: 175, unitSystem: 'si' as const };
  const values: Array<[string, number]> = [['weight', 115], ['waist', 115], ['ldl', 4.9]];
  /** The same record again, written after the erase and re-read as from another device. */
  async function refill(view: RenderResult) {
    await act(async () => {
      await saveChangedMeasurements(record, {}, getShownErase());
      for (const [metric, value] of values) await addMeasurement(metric, value, DAY, getShownErase());
      await flushRoadmapStore();
      window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT));
    });
    await waitFor(() => expect(view.container.querySelector('.mh-card .suggestion-head')).not.toBeNull(), { timeout: 3000 });
  }
  /** A reason opened on the first card that has one; its title. */
  function openReason(view: RenderResult): string {
    const card = [...view.container.querySelectorAll('.mh-card')].find(c => c.querySelector('.suggestion-sources'))!;
    fireEvent.click(card.querySelector('.suggestion-head')!);
    expect(card.querySelector('.evidence-content')).not.toBeNull();
    return card.querySelector('.suggestion-title-text')!.textContent!;
  }
  const cardTitled = (view: RenderResult, title: string) =>
    [...view.container.querySelectorAll('.mh-card')].find(c => c.querySelector('.suggestion-title-text')?.textContent === title);

  it("this tab's Delete all my data: the same plan comes back with its reason closed", async () => {
    const view = await show(() => seedGuest(record, values, [], DAY));
    const title = openReason(view);
    vi.stubGlobal('confirm', () => true);
    vi.stubGlobal('alert', () => {});
    fireEvent.click(await waitFor(() => deleteButton()));
    await waitFor(() => expect(view.container.querySelector('.mh-card .suggestion-head')).toBeNull(), { timeout: 3000 });
    await refill(view);
    const card = cardTitled(view, title)!;
    expect(card.querySelector('.suggestion-head')!.getAttribute('aria-expanded')).toBe('false');
    expect(view.container.querySelector('.evidence-content')).toBeNull();
  });

  it("another device's erase, once re-read: the same plan comes back with its reason closed", async () => {
    const view = await show(() => seedGuest(record, values, [], DAY));
    const title = openReason(view);
    vi.stubGlobal('alert', () => {});
    // deleteUserData is the erase as another writer of this record makes it;
    // the page learns of it through its re-read.
    await act(async () => { await deleteUserData(); });
    act(() => { window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT)); });
    await waitFor(() => expect(view.container.querySelector('.mh-card .suggestion-head')).toBeNull(), { timeout: 3000 });
    await refill(view);
    const card = cardTitled(view, title)!;
    expect(card.querySelector('.suggestion-head')!.getAttribute('aria-expanded')).toBe('false');
    expect(view.container.querySelector('.evidence-content')).toBeNull();
  });
});

describe('US-62 live fixes (2026-11-06): jumps clear the theme\'s sticky header; Back finds its row', () => {
  /** A theme header fixed over the viewport's top, 60px tall, as drstanfield.com's. */
  function themeHeader(height: number) {
    const bar = document.body.appendChild(document.createElement('header'));
    bar.style.position = 'fixed';
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: height, height } as DOMRect);
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [bar] });
    return () => { bar.remove(); delete (document as { elementsFromPoint?: unknown }).elementsFromPoint; };
  }

  it('a pill and a value page land 12px under a 60px theme header; with none, 12px under the top', async () => {
    const scrolled: Element[] = [];
    const how: Array<ScrollIntoViewOptions | undefined> = [];
    Element.prototype.scrollIntoView = function (this: Element, o?: boolean | ScrollIntoViewOptions) { scrolled.push(this); how.push(o as ScrollIntoViewOptions); };
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const off = themeHeader(60);
    fireEvent.click(view.getByRole('button', { name: 'Screening' }));
    const heading = view.container.querySelector<HTMLElement>('#mh-topic-screening')!;
    expect(scrolled.at(-1)).toBe(heading);
    expect(heading.style.scrollMarginTop).toBe('72px');
    fireEvent.click(rowNamed(view, '[data-topic="weight"]', 'Weight')!);
    // The page's own top (its Back link) lands 12px under the header (design re-check 2026-11-06).
    const valuePage = view.container.querySelector<HTMLElement>('.md-page:not(.mh-settings)')!;
    expect(scrolled.at(-1)).toBe(valuePage);
    expect(valuePage.style.scrollMarginTop).toBe('72px');
    // At once: the live theme's scroll-behavior: smooth slid it for up to a second (CI verify-live, PR 949).
    expect(how.at(-1)).toEqual({ behavior: 'instant', block: 'start' });
    off();
    fireEvent.click(view.getByRole('button', { name: '‹ Back' }));
    fireEvent.click(view.getByRole('button', { name: 'Supplements' }));
    expect(view.container.querySelector<HTMLElement>('#mh-topic-supplements')!.style.scrollMarginTop).toBe('12px');
  });

  it('Back from a value page focuses the row pressed and brings it into view, though the tap never focused it (WebKit)', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    view.getByRole('button', { name: 'Settings' }).focus(); // focus elsewhere, as WebKit leaves it on a tap
    const weight = rowNamed(view, '[data-topic="weight"]', 'Weight')!;
    fireEvent.click(weight);
    // The page's chart chunk loads first: its evaluation holds the thread for 0.4 s here and over 1 s on a loaded
    // CI runner, which ran out the focus wait below before the frame that focuses the row (flaked in shard 6).
    await waitFor(() => expect(view.container.querySelector('.md-page .history-loading')).toBeNull(), { timeout: 5000 });
    fireEvent.click(view.getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(document.activeElement).toBe(weight));
    expect(scrolled.at(-1)).toBe(weight);
  });
});

describe('US-62 AC10 (design review 2026-11-06): the value page leads with its latest value', () => {
  it('the weight page: "‹ Back", the latest value large with its unit, the ideal weight tile, every history value with its unit', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    fireEvent.click(rowNamed(view, '[data-topic="weight"]', 'Weight')!);
    const page = view.container.querySelector<HTMLElement>('.md-page')!;
    expect(within(page).getByRole('button', { name: '‹ Back' })).toBeTruthy();
    expect(page.querySelector('.md-page-latest-value')!.textContent).toBe('92.0');
    expect(page.querySelector('.md-page-latest-unit')!.textContent).toBe('kg');
    // The ideal weight tile says the target: no "Target:" line beside it.
    expect(within(page).getByText('Ideal body weight', { selector: '.stat-label' })).toBeTruthy();
    expect(page.querySelector('.md-page-target')).toBeNull();
    expect(page.querySelector('.md-page-range')).toBeNull();
    const units = [...page.querySelectorAll('.md-history-row')].map(r => r.querySelector('.alr-cell-unit')?.textContent);
    expect(units).toEqual(['kg', 'kg']);
    expect(page.querySelectorAll('.md-history-correct')).toHaveLength(units.length);
    expect(page.textContent).not.toContain('Tap a value to correct it.');
  });

  it('creatinine shows no target or stage and mouse users see Correct', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width') || q.includes('pointer: fine'), media: q, addEventListener() {}, removeEventListener() {} }));
    fireEvent.click(rowNamed(view, '[data-topic="bloodTests"]', 'Creatinine')!);
    const page = view.container.querySelector<HTMLElement>('.md-page')!;
    expect(page.querySelector('.md-page-range, .md-page-target, .md-page-tiles')).toBeNull();
    expect(page.querySelector('.md-page-latest-unit')!.textContent).toBe('µmol/L');
    expect(page.querySelector('.md-history-correct')!.textContent).toBe('Correct');
    expect(page.textContent).not.toContain('Click a value to correct it.');
  });
});

describe('US-05 AC4: a value page reads in its field\'s own unit', () => {
  it('LDL switched to mg/dL on an SI page: the latest value reads mg/dL', async () => {
    localStorage.setItem('health_roadmap_unit_overrides', JSON.stringify({ ldlC: 'conventional' }));
    const view = await show(RECORDS['a woman of 52 with her screenings answered']); // LDL 2.8 mmol/L
    fireEvent.click(rowNamed(view, '[data-topic="cholesterol"]', 'LDL cholesterol')!);
    const page = view.container.querySelector<HTMLElement>('.md-page')!;
    expect(page.querySelector('.md-page-latest-unit')!.textContent).toBe('mg/dL');
  });
});

describe('US-62 AC27: the desktop section list', () => {
  it('lists the sections the page holds, in order, as links in a nav landmark; one is current; none has an urgency dot', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const nav = view.getByRole('navigation', { name: 'My health sections' });
    const links = within(nav).getAllByRole('link');
    expect(links.map(l => l.querySelector('.mh-nav-title')!.textContent)).toEqual(
      [...view.container.querySelectorAll('.mh-topic .mh-topic-head h3')].map(h => h.textContent));
    expect(links.filter(l => l.getAttribute('aria-current') === 'location')).toHaveLength(1);
    // Section navigation has no urgency markers.
    const cholesterol = links.find(l => l.textContent?.startsWith('Cholesterol'))!;
    expect(cholesterol.getAttribute('href')).toBe('#mh-topic-cholesterol');
    fireEvent.click(cholesterol);
    expect(scrolled.at(-1)).toBe(view.container.querySelector('#mh-topic-cholesterol'));
    expect(cholesterol.getAttribute('aria-current')).toBe('location');
  });

  // US-62 AC33 (Brad 2026-11-09): Documents in the desktop list, only when the area shows; never on a phone.
  const withLetter = async () => {
    await RECORDS['urgent results, both cascades, a supplement']();
    await seedOpenDocuments([{ documentType: 'clinic_letter', title: 'Clinic letter', documentDate: '2026-09-01', contentMd: 'A letter.', metadata: {}, sourceFileName: 'letter.pdf' }]);
  };
  const navTitles = (view: RenderResult) => [...view.container.querySelectorAll('.mh-nav .mh-nav-title')].map(t => t.textContent);

  it('AC33: with a letter on record, "Documents" ends the list and jumps to the documents area', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    const view = await show(withLetter);
    const area = await waitFor(() => { const h = view.container.querySelector<HTMLElement>('#mh-topic-documents'); expect(h).not.toBeNull(); return h!; });
    expect(area.textContent).toBe('Documents');
    expect(navTitles(view).at(-1)).toBe('Documents');
    const link = within(view.getByRole('navigation', { name: 'My health sections' })).getByRole('link', { name: 'Documents' });
    expect(link.getAttribute('href')).toBe('#mh-topic-documents');
    fireEvent.click(link);
    expect(scrolled.at(-1)).toBe(area);
    expect(document.activeElement).toBe(area);
    // The pills stay the three (no room on a phone).
    expect([...view.container.querySelectorAll('.mh-pill')].map(p => p.textContent)).toEqual(['Blood tests', 'Screening', 'Supplements']);
  });

  it('AC33: with no documents (a blood-test report alone is not one), no entry and no area', async () => {
    const view = await show(async () => {
      await RECORDS['urgent results, both cascades, a supplement']();
      await seedOpenDocuments([{ documentType: 'pathology_report', title: 'Labs', documentDate: '2026-09-01', contentMd: '', metadata: { labArchive: true }, sourceFileName: 'labs.pdf' }]);
    });
    expect(navTitles(view).length).toBeGreaterThan(0);
    expect(navTitles(view)).not.toContain('Documents');
    expect(view.container.querySelector('#mh-topic-documents')).toBeNull();
  });

  it('AC33: on a phone the list is not drawn, so no Documents entry; the area still shows', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));
    const view = await show(withLetter);
    await waitFor(() => expect(view.container.querySelector('#mh-topic-documents')).not.toBeNull());
    expect(view.queryByRole('navigation', { name: 'My health sections' })).toBeNull();
    expect(view.queryByRole('link', { name: 'Documents' })).toBeNull();
  });
});

it.each([false, true])('US-79 AC29 Lp(a) follows the table immediately, legacy override %s', async legacy => {
  if (legacy) localStorage.setItem('health_roadmap_unit_overrides', JSON.stringify({ lpa: 'conventional' }));
  const view = await show(RECORDS['urgent results, both cascades, a supplement']);
  const row = () => [...view.container.querySelectorAll('.md-row')].find(r => r.textContent?.includes('Lp(a)'))!;
  expect(row().textContent).toContain(legacy ? 'mg/L' : 'nmol/L');
  expect((await recordOnDisk()).profile.lpaUnit).toBeUndefined();
  fireEvent.click(row());
  expect(view.container.querySelector('.md-page-latest-unit')?.textContent).toBe(legacy ? 'mg/L' : 'nmol/L');
  fireEvent.click(view.getByRole('button', { name: '‹ Back' }));
  fireEvent.click(view.getByText('All results as a table'));
  const radios = [...view.container.querySelectorAll<HTMLButtonElement>('.bt-row[data-metric="lpa"] [role="radio"]')];
  expect(radios.find(b => b.getAttribute('aria-checked') === 'true')?.textContent).toBe(legacy ? 'mg/L' : 'nmol/L');
  fireEvent.click(radios.find(b => b.textContent === 'mg/dL')!);
  expect(row().textContent).toContain('mg/dL');
  fireEvent.click(view.getByText('‹ Show as rows'));
  fireEvent.click(row());
  expect(view.container.querySelector('.md-page-latest-unit')?.textContent).toBe('mg/dL');
});
