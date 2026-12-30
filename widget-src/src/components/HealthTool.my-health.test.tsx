// @vitest-environment jsdom
import * as inputForm from '@roadmap/health-core/input-form';
import { DAY, RECORDS, show, topics, rowNamed } from './HealthTool.my-health.test-helpers';
import { describe, it, expect, vi } from 'vitest';
import { act, waitFor, fireEvent, within, type RenderResult } from '@testing-library/react';
import { saveScreening, recordScreen, deleteSupplementApi, getShownErase } from '../lib/roadmap-data';
import { seedGuest } from '../testing/health-tool-harness';
import { openSettings } from '../testing/settings';
import { trackProductEvent } from '../lib/server-api';

describe('US-62 AC17: the sections, in the iPhone\'s order', () => {
  it('Weight & diabetes, Sleep, Fitness, Blood pressure, Cholesterol, Screening, Skin, Blood tests, Supplements, Other; an empty one hidden, Blood tests never', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    // US-80 AC5: the supplement is a ticked row of the suggested list; its tick stops it, so it has no remove button.
    const controls = view.container.querySelector('.supplement-name + .supplement-controls')!;
    expect([...controls.children].map(el => el.className)).toEqual(['supplement-dose', 'supplement-unit']);
    // A card opens from its title row (US-73 AC18) to its guideline tags and "Why this suggestion?".
    const tagged = [...view.container.querySelectorAll<HTMLElement>('.suggestion-head')].find(head => {
      fireEvent.click(head);
      const found = !!head.closest('.suggestion-subsection')!.querySelector('.guideline-tag');
      if (!found) fireEvent.click(head);
      return found;
    })!;
    expect(tagged.getAttribute('aria-expanded')).toBe('true');
    const opened = tagged.closest('.suggestion-subsection')!;
    expect(opened.querySelector('.evidence-label')?.textContent).toContain('Why this suggestion?');
    expect(opened.querySelector('.guideline-tag > span')?.textContent).toBeTruthy();
    const ORDER = ['weight', 'sleep', 'fitness', 'bloodPressure', 'cholesterol', 'screening', 'skin', 'bloodTests', 'supplements', 'other'];
    const shown = topics(view);
    expect(shown).toEqual(ORDER.filter(t => shown.includes(t)));
    expect(shown).toEqual(expect.arrayContaining(['weight', 'bloodPressure', 'cholesterol', 'screening', 'bloodTests', 'supplements']));
    expect(shown).not.toContain('other'); // nothing unknown in this plan
    for (const t of shown) {
      const section = view.container.querySelector(`[data-topic="${t}"]`)!;
      expect(section.querySelector('.md-row, .suggestion-card, .mh-record-row, .supplement-add'), t).not.toBeNull();
    }
    expect(view.container.querySelector('h2.mh-title')?.textContent).toBe('My health');
  });

  const DOCTOR_LINE = 'For education, not medical advice. Always talk to your doctor.';
  const lines = (view: RenderResult) => [...view.container.querySelectorAll('p.mh-education')];
  it('US-73 AC13 (App Review 1.4.1): on a phone the doctor line sits right under the (hidden) title, before the pills', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    expect(lines(view)).toHaveLength(1);
    const line = view.container.querySelector('.mh-header + p.mh-education');
    expect(line?.textContent).toBe(DOCTOR_LINE);
    const pills = view.container.querySelector('.mh-pills')!;
    expect(line!.compareDocumentPosition(pills) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // Desktop, with the chat column or without: the line is on My health's title row, after the title and
  // before Sign in, never above the columns (Brad 2026-11-23).
  it.each([
    ['a desktop under 1200px, with no chat column', (q: string) => q.includes('min-width') && !q.includes('1200px')],
    ['a desktop beside the chat column', (q: string) => q.includes('min-width')],
  ])('US-73 AC13: on %s the doctor line sits on the title row, right after "My health"', async (name, matches) => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: matches(q), media: q, addEventListener() {}, removeEventListener() {} }));
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    expect(view.container.querySelector('.health-tool-chat') !== null).toBe(name.includes('beside'));
    expect(lines(view)).toHaveLength(1);
    const line = view.container.querySelector('.mh-header .mh-title + p.mh-education');
    expect(line?.textContent).toBe(DOCTOR_LINE);
    const actions = view.container.querySelector('.mh-header-actions');
    if (actions) expect(line!.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.container.querySelector('.health-tool-content > p')).toBeNull();
  });

  /** Cancer screening's parts: its questions (the screening form) and its note (US-62 AC41). */
  const screening = (view: RenderResult) => {
    const section = view.container.querySelector('.mh-topic[data-topic="screening"]');
    return section && { questions: section.querySelector('.mh-record-row') !== null, note: section.querySelector('.mh-screening-note')?.textContent ?? null };
  };

  // US-73 AC18: My health's topic cards close to their title, but a screening sheet draws its suggestions open, as the
  // iPhone's sheet does: the description shows with no press, and no card control sits in the sheet.
  it('a screening sheet shows its suggestion with its description, no press needed', async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; }; // jsdom has none
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
    const view = await show(() => seedGuest({ sex: 'male', heightCm: 180, birthYear: new Date().getFullYear() - 55, birthMonth: 1, unitSystem: 'si' }, [['weight', 80]], [], DAY));
    const rows = [...view.container.querySelectorAll<HTMLElement>('.mh-topic[data-topic="screening"] .mh-record-row')];
    expect(rows.length).toBeGreaterThan(0);
    let shown = false;
    for (const row of rows) {
      fireEvent.click(row);
      const sheet = view.container.querySelector('dialog')!;
      const desc = sheet.querySelector('.suggestion-subsection .suggestion-desc');
      if (desc) {
        expect(desc.textContent).toBeTruthy();
        expect(sheet.querySelector('.suggestion-head')).toBeNull();
        shown = true;
      }
      fireEvent.click(sheet.querySelector('.md-back')!);
      if (shown) break;
    }
    expect(shown).toBe(true);
  });

  // US-62 AC41 (Brad 2026-11-26): where no screening question applies, Cancer screening shows the iPhone's note, no questions.
  it('a 25-year-old, too young for any screening, has Cancer screening with its note and no questions', async () => {
    const view = await show(() => seedGuest({ sex: 'male', heightCm: 180, birthYear: new Date().getFullYear() - 25, birthMonth: 1, unitSystem: 'si' }, [['weight', 80]], [], DAY));
    expect(topics(view).length).toBeGreaterThan(0); // the plan is drawn
    expect(screening(view)).toEqual({ questions: false, note: 'No screening questions apply at your age and sex yet.' });
  });

  // US-07 AC1k (Brad 2026-11-12, D9): from 86 with no sex no cancer group applies, so no questions; at 85 colorectal's still does.
  // Since US-62 AC41 the section holds the note instead. The LDL opens the whole form with no sex recorded (opensFullForm), as a returning record does.
  it('an 86-year-old with no sex recorded has the note and no screening questions, and an 85-year-old has questions', async ({ onTestFinished }) => {
    // Screening uses UTC months, while the form reads local dates.
    vi.useFakeTimers({ now: new Date(`${DAY}T12:00:00Z`), toFake: ['Date'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const at = (age: number) => show(() => seedGuest({ heightCm: 170, birthYear: new Date().getFullYear() - age, birthMonth: 1, unitSystem: 'si' }, [['weight', 70], ['ldl', 2.8]], [], DAY));
    const old = await at(86);
    expect(topics(old).length).toBeGreaterThan(0); // the plan is drawn
    expect(screening(old)).toEqual({ questions: false, note: 'Some screening questions depend on your sex. Add it in About you.' });
    old.unmount();
    expect(screening(await at(85))).toEqual({ questions: true, note: null });
  });

});

describe('US-79 AC29', () => {
  it.each(Object.keys(RECORDS))('renders every topic, row and card once in its place for %s', async name => {
    const view = await show(RECORDS[name]);
    const { myData: data, plan } = recordScreen(new Date(), {})!;
    if (!('sections' in plan) || !plan.topics) throw Error('No record layout');
    const sections = view.container.querySelectorAll('.mh-topic');
    expect(sections.length).toBeGreaterThan(0);
    const topic = (id: string) => {
      const matching = [...sections].filter(s => s.getAttribute('data-topic') === id);
      expect(matching).toHaveLength(1);
      return matching[0];
    };
    expect(new Set(topics(view)).size).toBe(sections.length);
    for (const section of plan.topics.sections) {
      const area = topic(section.topic);
      expect(area.querySelector('h3')?.textContent).toBe(section.title);
      expect([...area.querySelectorAll('.suggestion-title-text')].map(t => t.textContent))
        .toEqual(section.cards.flatMap(c => c.suggestions.map(s => s.title)));
    }
    const rows = (id: string) => [...topic(id).querySelectorAll('.md-row-label')].map(r => r.textContent);
    const label = (key: string) => [...data.vitals, ...data.bloodTests].find(r => r.metric === key)!.label;
    const kidney = data.egfr ? ['eGFR'] : [];
    expect(rows('weight')).toEqual([data.vitals.find(r => r.metric === 'waist')?.latest ? 'Waist-to-height' : label('waist'), label('weight'), label('hba1c')]);
    expect(rows('bloodPressure')).toEqual([label('blood_pressure'), label('creatinine'), ...kidney]);
    expect(rows('cholesterol')).toEqual(data.planRows.cholesterol.map(k => k === 'nonHdl' ? 'Non-HDL cholesterol' : label(k)));
    expect(rows('bloodTests')).toEqual([...data.bloodTests.flatMap(r => r.metric === 'creatinine' ? [r.label, ...kidney] : [r.label]),
      ...data.labTests.filter(r => 'lab:' + r.metric !== data.planRows.egfrHides).map(r => r.label)]);
    for (const id of ['weight', 'cholesterol']) {
      expect([...topic(id).querySelectorAll('.mh-record-row')].map(b => b.textContent))
        .toEqual(data.medicines.filter(r => r.topic === id).map(r => r.label + (r.summary ?? 'Add')));
    }
    expect([...topic('supplements').querySelectorAll('.supplement-name')].map(el => el.textContent)).toEqual(data.supplements.active.map(s => s.name));
    for (const group of plan.topics.screenings) {
      for (const s of group.suggestions.slice(0, 1)) {
        const line = /-(overdue|upcoming)$/.test(s.id) ? s.description : s.title;
        expect([...topic('screening').querySelectorAll('.md-row-meta')].filter(el => el.textContent?.startsWith(line))).toHaveLength(1);
      }
    }
    const tests = data.screenings.flatMap(s => s.groups.map(g => g.title || s.title));
    if (tests.length) expect([...topic('screening').querySelectorAll('.mh-record-row')].map(b => b.firstChild?.firstChild?.textContent)).toEqual(tests);
    expect(view.container.querySelector('.mh-banner,.mh-status,.suggestion-urgent,.medication-cascade,.suggestion-highlight')).toBeNull();
    const readings = [...view.container.querySelectorAll('.md-row')];
    expect(readings.length).toBeGreaterThan(0);
    for (const row of readings) {
      expect(row.querySelector('[class*="md-status"],[class*="grade"]')).toBeNull();
      expect(row.textContent).not.toMatch(/target|optimal|normal|above range|below range/i);
    }
  });

  it.each(['a known minor', 'urgent results, both cascades, a supplement'])('opens only the approved questions for %s', async name => {
    HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
    const view = await show(RECORDS[name]);
    const cards = recordScreen(new Date(), {})!.plan.questions!.cards;
    expect(cards.map(c => c.id).sort()).toEqual(name === 'a known minor' ? ['protein'] : ['apob', 'blood-pressure', 'protein', 'weight-sugar']);
    const folded = name === 'a known minor' ? [] : cards.filter(c => c.id === 'protein');
    expect(view.container.querySelectorAll('.mh-topic .mh-question-row')).toHaveLength(cards.length - folded.length);
    for (const card of folded) {
      expect(view.queryByRole('button', { name: card.label })).toBeNull();
      fireEvent.click(view.getByRole('button', { name: /^Daily protein/ }));
    }
    if (name === 'a known minor') {
      expect(view.getByText('This plan is built for adults')).toBeTruthy();
      expect(view.container.querySelector('.email-capture, .us-product, .reminders-section')).toBeNull();
    }
    for (const card of cards) {
      const button = view.getByRole('button', { name: card.label });
      fireEvent.click(button);
      const dialog = view.getByRole('dialog', { name: card.label });
      expect(dialog.textContent).toContain(card.lead);
      for (const section of card.sections) expect(dialog.textContent).toContain(section.heading);
      expect([...dialog.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(card.sources.map(s => s.url));
      fireEvent.click(within(dialog).getByText('Done'));
      expect(document.activeElement).toBe(button);
    }
  });
});

describe('US-62 AC17: the jump pills', () => {
  it('three pills, Blood tests, Screening, Supplements, each scrolling to its heading', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const pills = [...view.container.querySelectorAll<HTMLButtonElement>('.mh-pills .mh-pill')];
    expect(pills.map(p => p.textContent)).toEqual(['Blood tests', 'Screening', 'Supplements']);
    for (const [pill, topic] of [[pills[0], 'bloodTests'], [pills[1], 'screening'], [pills[2], 'supplements']] as const) {
      fireEvent.click(pill);
      const heading = view.container.querySelector(`#mh-topic-${topic}`)!;
      expect(scrolled.at(-1)).toBe(heading);
      expect(document.activeElement).toBe(heading);
    }
  });
});

describe('US-62 AC21: the rows', () => {
  it('US-62 shows the waist in the person’s units beside the ratio date', async () => {
    const view = await show(() => seedGuest({ sex: 'male', heightCm: 180, birthYear: 1980, birthMonth: 1, unitSystem: 'conventional' }, [['weight', 80], ['waist', 101.6]], [], '2026-08-10'));
    const waist = rowNamed(view, '[data-topic="weight"]', 'Waist-to-height')!;
    expect(waist.querySelector('.md-row-meta')!.textContent).toBe('40.0 in · Aug 2026');
  });

  it('waist-to-height leads Weight & diabetes without a target, the series\' value and the one before; weight shows the BMI; HbA1c in both topics', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const weightRows = [...view.container.querySelectorAll('[data-topic="weight"] .md-row-label')].map(l => l.textContent);
    expect(weightRows).toEqual(['Waist-to-height', 'Weight', 'HbA1c']);
    const whtr = rowNamed(view, '[data-topic="weight"]', 'Waist-to-height')!;
    expect(whtr.querySelector('.md-row-meta')!.textContent).toBe('101 cm · Oct 2026');
    expect(whtr.querySelector('.md-row-value')!.textContent).toBe(`${(101 / 178).toFixed(2)} (${(104 / 178).toFixed(2)})`);
    expect(rowNamed(view, '[data-topic="weight"]', 'Weight')!.querySelector('.md-row-meta')!.textContent).toBe(`BMI ${Math.round(92 / 1.78 ** 2 * 10) / 10} · Oct 2026`);
    expect(rowNamed(view, '[data-topic="bloodTests"]', 'HbA1c')).toBeDefined();
    // The ratio's row opens the waist's page.
    fireEvent.click(whtr);
    expect(within(view.container.querySelector<HTMLElement>('.md-page')!).getByRole('heading', { name: 'Waist' })).toBeTruthy();
  });

  it('US-62 AC21a: a height typed in Settings that the plan refuses gives no ratio, so the waist row leads; a height it takes brings the ratio back', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    openSettings();
    fireEvent.click([...document.querySelectorAll<HTMLElement>('.mh-settings button')].find(b => b.textContent?.startsWith('Height'))!);
    const type = (value: string) => fireEvent.change(document.querySelector<HTMLInputElement>('#heightCm')!, { target: { value } });
    const firstRow = () => view.container.querySelector('[data-topic="weight"] .md-row-label')?.textContent;
    for (const refused of ['300', '17']) {
      type(refused);
      await waitFor(() => expect(firstRow(), refused).toBe('Waist'));
      expect(rowNamed(view, '[data-topic="weight"]', 'Waist-to-height'), refused).toBeUndefined();
    }
    type('200');
    await waitFor(() => expect(rowNamed(view, '[data-topic="weight"]', 'Waist-to-height')?.querySelector('.md-row-value')?.textContent)
      .toBe(`${(101 / 200).toFixed(2)} (${(104 / 200).toFixed(2)})`));
  });

  it('one eGFR row under creatinine, in Blood pressure and Blood tests: the plan\'s value, "Calculated", the day before in brackets', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    for (const scope of ['[data-topic="bloodPressure"]', '[data-topic="bloodTests"]']) {
      const labels = [...view.container.querySelectorAll(`${scope} .md-row-label`)].map(l => l.textContent);
      expect(labels.filter(l => l === 'eGFR'), scope).toHaveLength(1);
      expect(labels.indexOf('eGFR'), scope).toBe(labels.indexOf('Creatinine') + 1);
      const egfr = rowNamed(view, scope, 'eGFR')!;
      expect(egfr.querySelector('.md-row-meta')!.textContent).toMatch(/Calculated · Oct 2026$/);
      expect(egfr.querySelector('.md-row-prev')).not.toBeNull();
    }
    const source = rowNamed(view, '[data-topic="bloodTests"]', 'eGFR')!;
    fireEvent.click(source);
    const shown = view.container.querySelector('.md-page .md-row');
    expect(shown?.textContent).toBe(source.textContent);
    expect(shown?.matches('button')).toBe(false);
    expect(!!shown?.querySelector('svg')).toBe(!!source.querySelector('svg'));
  });

  it('a lab eGFR the plan uses: the one row says "Lab result" and opens the lab\'s page, which links to creatinine; no second eGFR row', async () => {
    const view = await show(RECORDS['a low lab eGFR']);
    const labels = [...view.container.querySelectorAll('[data-topic="bloodTests"] .md-row-label')].map(l => l.textContent);
    expect(labels.filter(l => /eGFR/.test(l ?? ''))).toEqual(['eGFR']);
    const egfr = rowNamed(view, '[data-topic="bloodTests"]', 'eGFR')!;
    expect(egfr.querySelector('.md-row-meta')!.textContent).toMatch(/Lab result · Oct 2026$/);
    expect(egfr.querySelector('.md-row-value')!.textContent).toBe('38');
    fireEvent.click(egfr);
    const page = view.container.querySelector<HTMLElement>('.md-page')!;
    expect(within(page).getByRole('button', { name: 'Creatinine' })).toBeTruthy();
    expect(page.querySelector('.md-page-latest-value')?.textContent).toBe('38');
    expect(page.querySelector('.md-row')).toBeNull();
  });

  it('Cholesterol leads with ApoB, LDL, total, HDL, then non-HDL when the plan works it out, triglycerides and Lp(a)', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const labels = [...view.container.querySelectorAll('[data-topic="cholesterol"] .md-row-label')].map(l => l.textContent);
    expect(labels).toEqual(['ApoB', 'LDL cholesterol', 'Total cholesterol', 'HDL cholesterol', 'Triglycerides', 'Lp(a)'].flatMap(l => (l === 'Triglycerides' ? labels.includes('Non-HDL cholesterol') ? ['Non-HDL cholesterol', l] : [l] : [l])));
  });
});

describe('US-62 AC22, AC23: Blood tests and Supplements', () => {
  it('US-73 AC14: "Upload labs" sits on the Weight & diabetes, Cholesterol and Blood tests headings only; each opens the upload and names its heading', async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; }; // the frame (US-12 AC34); jsdom has none
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const heads = [...view.container.querySelectorAll<HTMLElement>('.mh-topic')]
      .filter(t => within(t.querySelector<HTMLElement>('.mh-topic-head')!).queryByRole('button', { name: 'Upload labs' }));
    expect(heads.map(t => t.dataset.topic)).toEqual(['weight', 'cholesterol', 'bloodTests']);
    expect(view.getAllByRole('button', { name: 'Upload labs' })).toHaveLength(3);
    expect(heads.map(head => head.querySelectorAll('.mh-topic-head button').length)).toEqual([1, 1, 1]);
    for (const head of heads) {
      vi.mocked(trackProductEvent).mockClear();
      expect(view.queryByRole('dialog', { name: 'Upload labs' })).toBeNull();
      fireEvent.click(within(head.querySelector<HTMLElement>('.mh-topic-head')!).getByRole('button', { name: 'Upload labs' }));
      // The first press opens the frame while the window's lazy chunk loads (US-12 AC34); the window then shows.
      expect(await view.findByRole('dialog', { name: 'Upload labs' })).toBeTruthy();
      expect(vi.mocked(trackProductEvent).mock.calls).toEqual([['upload_labs_opened', { placement: head.dataset.topic }]]);
      fireEvent.click(view.getByRole('button', { name: 'Close upload' }));
    }
  });

  it('"Add blood test" and "All results as a table" end Blood tests\' rows', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const section = view.container.querySelector<HTMLElement>('[data-topic="bloodTests"]')!;
    const add = within(section).getByRole('button', { name: '+ Add a blood test' });
    const table = within(section).getByRole('button', { name: 'All results as a table' });
    expect(add.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(add);
    expect(within(section).getByLabelText('Blood test')).toBeTruthy(); // the existing add (US-21)
  });

  it('shows stopped supplements and restarts the same dose only on request', async () => {
    const view = await show(async () => {
      await RECORDS['urgent results, both cascades, a supplement']();
      await deleteSupplementApi('magnesium', getShownErase());
    });
    const section = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    expect(section.textContent).toContain('Stopped');
    expect(section.textContent).toContain('Magnesium');
    expect(recordScreen(new Date(), {})!.myData.supplements.active).toHaveLength(0);
    // US-80 AC5: the list shows it unticked too.
    expect(within(section).getByRole('checkbox', { name: 'Magnesium' })).toHaveProperty('checked', false);
    fireEvent.click(within(section).getByText('Taking again'));
    await waitFor(() => expect(recordScreen(new Date(), {})!.myData.supplements.active).toMatchObject([{ name: 'Magnesium', dose: 300, unit: 'mg' }]));
    expect(section.querySelectorAll('.supplement-row')).toHaveLength(1);
  });

  it('US-80 AC5: a stopped supplement ticked in the list comes back with its dose, as "Taking again" does', async () => {
    const view = await show(async () => {
      await RECORDS['urgent results, both cascades, a supplement']();
      await deleteSupplementApi('magnesium', getShownErase());
    });
    const section = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    fireEvent.click(within(section).getByRole('checkbox', { name: 'Magnesium' }));
    await waitFor(() => expect(recordScreen(new Date(), {})!.myData.supplements.active).toMatchObject([{ name: 'Magnesium', dose: 300, unit: 'mg' }]));
    expect(within(section).getByRole('checkbox', { name: 'Magnesium' })).toHaveProperty('checked', true);
  });

  it('US-62 AC66: "About supplements" shows only over a card, so with no height there is none', async () => {
    const view = await show(() => seedGuest({ sex: 'male', birthYear: new Date().getFullYear() - 55, birthMonth: 1, unitSystem: 'si' }, [['weight', 80], ['ldl', 2.8]], [], DAY));
    const section = await waitFor(() => {
      const found = view.container.querySelector<HTMLElement>('[data-topic="supplements"]');
      expect(found).toBeTruthy();
      return found!;
    });
    expect([...section.querySelectorAll('.mh-taken-title')].map(h => h.textContent)).toEqual(['What you take']);
  });

  // US-80 AC13 (amends US-73 AC19 on the web): the suggested list first, then the person's other supplements and the
  // add row in core's words; no "What you take" or "About supplements" heading. A plan-less screen keeps the layout.
  async function checkLayout(count: number) {
    const layout = inputForm.supplementLayout(count);
    const view = await show(RECORDS[count ? 'urgent results, both cascades, a supplement' : 'a woman of 52 with her screenings answered']);
    const section = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    expect(section.querySelectorAll('.supplement-row')).toHaveLength(count);
    expect(section.querySelectorAll('.mh-taken-title')).toHaveLength(0);
    expect(section.textContent).not.toContain('About supplements');
    const add = within(section).getByRole('button', { name: '+ ' + layout.add });
    const list = section.querySelector('.supplement-list')!;
    expect(list.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section.querySelectorAll('.supplement-list input[type=checkbox]:checked')).toHaveLength(count);
  }

  it.each([0, 1])('US-62 AC23, US-80 AC13: the suggested list, then the add row, for %i taken', checkLayout);
  it('US-62 AC23 follows core\'s add words', async () => {
    const spy = vi.spyOn(inputForm, 'supplementLayout').mockReturnValue({
      order: ['cards', 'taking'], taking: 'List', cards: 'Cards', add: 'New item',
    });
    try { await checkLayout(1); } finally { spy.mockRestore(); }
  });

  it('Supplements: the suggested list, my other supplements, then "Add another supplement"; no quick-add chips', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const section = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    const list = section.querySelector('.supplement-list');
    const mine = section.querySelector('.supplement-row');
    expect(list && mine && list.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const add = within(section).getByRole('button', { name: '+ Add another supplement' });
    expect(mine!.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.container.querySelector('.supplement-chip')).toBeNull();
  });

  it('AC30c: "+ Add another supplement" is the same row as "+ Add a blood test", opening its search focused', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const supplements = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    const bloodTests = view.container.querySelector<HTMLElement>('[data-topic="bloodTests"]')!;
    const add = within(supplements).getByRole('button', { name: '+ Add another supplement' });
    const test = within(bloodTests).getByRole('button', { name: '+ Add a blood test' });
    expect(add.className).toBe(test.className);
    expect(add.parentElement!.classList.contains('mh-add-test')).toBe(true);
    expect(test.parentElement!.classList.contains('mh-add-test')).toBe(true);
    fireEvent.click(add);
    // Focused inside the tap itself (US-01 AC6), so a phone opens its keyboard.
    expect(document.activeElement).toBe(within(supplements).getByPlaceholderText('Add another supplement...'));
  });

  it('AC30c: the search goes back to its row when left empty, on Escape, and once a supplement is added', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const supplements = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    const row = () => within(supplements).queryByRole('button', { name: '+ Add another supplement' });
    const search = () => within(supplements).queryByPlaceholderText('Add another supplement...') as HTMLInputElement | null;
    // Left empty: a tap on nothing focusable takes the focus out with no relatedTarget, as browsers do.
    fireEvent.click(row()!);
    fireEvent.blur(search()!, { relatedTarget: null });
    expect(search()).toBeNull();
    expect(row()).not.toBeNull();
    // Something typed stays open when left.
    fireEvent.click(row()!);
    fireEvent.change(search()!, { target: { value: 'Tau' } });
    fireEvent.blur(search()!, { relatedTarget: null });
    expect(search()!.value).toBe('Tau');
    // Escape: back to the row, the focus on it.
    fireEvent.keyDown(search()!, { key: 'Escape' });
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(row());
    // A supplement added: back to the row, the focus on it, the supplement listed. A press in the
    // list is default-prevented, so the search keeps the focus and its blur never closes it first.
    fireEvent.click(row()!);
    fireEvent.change(search()!, { target: { value: 'Taurine test' } });
    const custom = supplements.querySelector('.supplement-custom')!;
    expect(fireEvent.mouseDown(custom)).toBe(false);
    fireEvent.click(custom);
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(row());
    expect([...supplements.querySelectorAll('.supplement-name')].map(n => n.textContent)).toContain('Taurine test');
  });

  it('AC30c (#985): Tab from the empty search through its list and out past the last option: back to the row', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const supplements = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    const row = () => within(supplements).queryByRole('button', { name: '+ Add another supplement' });
    const search = () => within(supplements).queryByPlaceholderText('Add another supplement...') as HTMLInputElement | null;
    const options = () => [...supplements.querySelectorAll<HTMLButtonElement>('.supplement-dropdown-item')];
    fireEvent.click(row()!);
    expect(document.activeElement).toBe(search());
    // Empty, the list shows every option. Focus moves into it, then down it: the search stays open.
    expect(options().length).toBeGreaterThan(1);
    act(() => options()[0].focus());
    act(() => options().at(-1)!.focus());
    expect(search()).not.toBeNull();
    expect(document.activeElement).toBe(options().at(-1));
    // Out past the last option, onto a supplement's tick in the list (US-80): the row is back.
    act(() => supplements.querySelector<HTMLInputElement>('.supplement-tick')!.focus());
    expect(search()).toBeNull();
    expect(row()).not.toBeNull();
  });

  it('AC30c: by keyboard, Escape on an option closes to the row, and Enter on one adds it, the focus on the row', async () => {
    const view = await show(RECORDS['urgent results, both cascades, a supplement']);
    const supplements = view.container.querySelector<HTMLElement>('[data-topic="supplements"]')!;
    const row = () => within(supplements).queryByRole('button', { name: '+ Add another supplement' });
    const search = () => within(supplements).queryByPlaceholderText('Add another supplement...') as HTMLInputElement | null;
    const options = () => [...supplements.querySelectorAll<HTMLButtonElement>('.supplement-dropdown-item')];
    // Escape on a focused option.
    fireEvent.click(row()!);
    act(() => options()[0].focus());
    fireEvent.keyDown(options()[0], { key: 'Escape' });
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(row());
    // Enter on a focused option: a browser turns it into the button's click.
    fireEvent.click(row()!);
    act(() => options()[0].focus());
    const name = options()[0].textContent!;
    fireEvent.click(options()[0]);
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(row());
    expect([...supplements.querySelectorAll('.supplement-name')].map(n => n.textContent)).toContain(name);
  });
});

it('US-73 AC30 jumps to and focuses the overdue row and US-17 AC20 shows the PSA date', async () => {
  const view = await show(async () => {
    await seedGuest({ sex: 'male', heightCm: 180, birthYear: new Date().getFullYear() - 55, birthMonth: 1 }, [['weight', 80]], [], DAY);
    for (const [key, value] of [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2021-09'],
      ['prostate_discussion', 'will_screen'], ['prostate_last_date', '2021-10']]) await saveScreening(key, value, getShownErase());
  });
  const target = view.getByText('Colorectal', { selector: '.mh-record-row span' }).closest('button')!;
  target.scrollIntoView = vi.fn();
  fireEvent.click(view.getByRole('button', { name: 'Colorectal screening is due and 1 more' }));
  expect(document.activeElement).toBe(target);
  expect(target.scrollIntoView).toHaveBeenCalled();
  expect(view.getByText('Prostate', { selector: '.mh-record-row span' }).closest('button')?.textContent).toContain('PSA test · Due now');
});

it('US-17 AC20 opens the lab value page with the matching blood test reminder', async () => {
  const view = await show(() => seedGuest({ sex: 'male', heightCm: 180, birthYear: 1970 }, [['weight', 80], ['ldl', 3]], [], '2021-10-01'));
  fireEvent.click(rowNamed(view, '[data-topic="cholesterol"]', 'LDL cholesterol')!);
  expect(view.container.querySelector('.md-page')?.textContent).toContain('Lipid panel blood test · Due now');
});

it('US-73 AC30 / US-17 AC20 jumps to the DEXA row with the matching reminder', async () => {
  const view = await show(async () => {
    await seedGuest({ sex: 'female', heightCm: 165, birthYear: 1955, birthMonth: 1 }, [['weight', 70]], [], DAY);
    for (const [key, value] of [['dexa_screening', 'dexa_scan'], ['dexa_last_date', '2015-06'],
      ['dexa_result', 'normal']]) await saveScreening(key, value, getShownErase());
  });
  const target = view.getByText('DEXA bone density scan · Due now', { selector: '.mh-record-row span' }).closest('button')!;
  target.scrollIntoView = vi.fn();
  fireEvent.click(view.getByRole('button', { name: 'DEXA bone density scan is due' }));
  expect(document.activeElement).toBe(target);
  expect(target.scrollIntoView).toHaveBeenCalled();
});
