// @vitest-environment jsdom
import { beforeAll, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { aboutPage, guideLink } from '@roadmap/health-core/library/links';
import { libraryIndex } from '@roadmap/health-core/library/catalogue';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { RECORDS, show, rowNamed } from './HealthTool.my-health.test-helpers';
import { HealthTool } from './HealthTool';
import { seedGuest } from '../testing/health-tool-harness';
import { recordScreen } from '../lib/roadmap-data';

vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

beforeAll(async () => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  await import('./library/LibraryReader');
});

it('US-79 AC32 offers no Guides button on My health', async () => {
  const view = await show(RECORDS['a known minor']);
  expect(view.queryByText(libraryLabels.guides)).toBeNull();
});

it('US-79 AC32 opens the shared answer at every card and screening, with none at export', async () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const reached = new Set<string>();
  for (const name of ['a known minor', 'a woman of 52 with her screenings answered', 'a man of 66 who will screen, PSA 6.5, a former smoker', 'a low lab eGFR']) {
    const view = await show(RECORDS[name]);
    const screen = recordScreen(new Date(), {})!;
    async function check(scope: Element, ...answers: ReturnType<typeof guideLink>[]) {
      const links = answers.filter(link => link !== null);
      const buttons = [...scope.querySelectorAll<HTMLButtonElement>('.hr-guide')];
      expect(buttons.map(b => b.textContent)).toEqual(links.map(link => link.label));
      for (const [i, link] of links.entries()) {
        fireEvent.click(buttons[i]);
        await waitFor(() => expect(document.activeElement?.textContent).toBe(link.title));
        reached.add(link.id);
        fireEvent.click(view.container.querySelector('.hr-library .md-back')!);
        await waitFor(() => expect(document.activeElement).toBe(buttons[i]));
      }
    }
    if (name === 'a known minor') await check(view.container.querySelector('.mh-pdf')!);
    if (name.startsWith('a woman')) {
      expect(view.queryByText('Measure your waist circumference')).toBeNull();
      expect(view.queryByText('About Weight and waist')).toBeNull();
      const waist = screen.myData.vitals.find(row => row.metric === 'waist')!;
      expect(rowNamed(view, '[data-topic="weight"]', waist.label)?.textContent).toContain('Add');
      const meds = view.getAllByText('Medications', { selector: '.mh-group-label' });
      expect(meds).toHaveLength(2);
      for (const label of meds) expect(label.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    }
    for (const card of screen.plan.questions?.cards ?? []) {
      if (card.id === 'protein' && name !== 'a known minor') fireEvent.click(view.getByText(/^Daily protein:/));
      fireEvent.click(view.getByText(card.label));
      const sheet = view.container.querySelector('dialog.mh-sheet')!;
      if (card.id === 'weight-sugar') expect(sheet.textContent).toContain('How to measure your waist');
      await check(sheet, guideLink('question', card.id));
      fireEvent.click(sheet.querySelector('.md-back')!);
    }
    const groups = screen.myData.screenings.flatMap(s => s.groups);
    const rows = view.container.querySelectorAll('[data-topic="screening"] .mh-record-row');
    for (const [i, group] of groups.entries()) {
      fireEvent.click(rows[i]);
      const sheet = view.container.querySelector('dialog.mh-sheet')!;
      await check(sheet, aboutPage(group.id));
      fireEvent.click(sheet.querySelector('.md-back')!);
    }
    if (name === 'a low lab eGFR') {
      const { vitals, bloodTests, labTests } = screen.myData;
      for (const { metric, label } of [...vitals, ...bloodTests, ...labTests]) {
        const about = aboutPage(metric);
        const extra = guideLink('value', metric);
        if (!about && !extra) continue;
        const row = rowNamed(view, '.mh-topics', label);
        expect(row, metric).toBeTruthy();
        fireEvent.click(row!);
        const page = view.container.querySelector('.md-page')!;
        await check(page, about, extra);
        fireEvent.click(page.querySelector('.md-back')!);
        await waitFor(() => expect(page.isConnected).toBe(false));
      }
    }
    view.unmount();
  }
  expect(libraryIndex().groups.flatMap(g => g.pages).filter(p => !reached.has(p.id)).map(p => p.id)).toEqual([]);
}, 20000);

it.each([
  ['Escape', 'screening sheet', aboutPage('breast')!],
  ['browser Back', 'screening sheet', aboutPage('breast')!],
  ['browser Back', 'ratio question', guideLink('question', 'weight-sugar')!],
] as const)('US-79 AC32 %s returns from the reader to the link in the %s', async (action, place, guide) => {
  vi.stubGlobal('scrollTo', vi.fn());
  const view = await show(RECORDS['a woman of 52 with her screenings answered']);
  if (place === 'screening sheet') {
    const groups = recordScreen(new Date(), {})!.myData.screenings.flatMap(s => s.groups);
    const rows = view.container.querySelectorAll('[data-topic="screening"] .mh-record-row');
    fireEvent.click(rows[groups.findIndex(group => group.id === 'breast')]);
  } else fireEvent.click(view.getByText('What is waist-to-height ratio?'));
  const sheet = view.container.querySelector<HTMLDialogElement>('dialog.mh-sheet');
  const scope = sheet!;
  const link = scope.querySelector<HTMLButtonElement>('.hr-guide')!;

  expect(link.textContent).toBe(guide.label);
  fireEvent.click(link);
  await waitFor(() => expect(document.activeElement?.textContent).toBe(guide.title));

  if (place === 'screening sheet') {
    expect(sheet?.querySelector('.mh-settings-head')?.closest('[hidden]')).toBeTruthy();
    expect(sheet?.querySelector('.hr-library .md-back')?.closest('[hidden]')).toBeNull();
  }
  if (action === 'Escape') {
    // jsdom does not turn Escape into the native dialog's cancel event.
    expect(fireEvent(sheet!, new Event('cancel', { cancelable: true }))).toBe(false);
  } else {
    act(() => history.back());
  }
  await waitFor(() => expect(document.activeElement).toBe(link));
  expect(view.container.querySelector('.hr-library article')).toBeNull();
  expect(link.closest('[hidden]')).toBeNull();
  if (place === 'screening sheet') {
    expect(sheet?.open).toBe(true);
    act(() => history.back());
    await waitFor(() => expect(sheet!.isConnected).toBe(false));
    expect(history.state?.hrValuePage).toBeFalsy();
  }
});

it('US-79 AC33 shows closed questions on an empty record and returns to ApoB on dialog cancel', async () => {
  await seedGuest({});
  const view = render(<HealthTool/>);
  const name = 'How do I lower my ApoB?';
  const button = await view.findByRole('button', { name });
  const topics = view.container.querySelector('.mh-topics')!;
  expect(topics.previousElementSibling?.matches('.about-card')).toBe(true);
  expect(topics.nextElementSibling?.matches('.plan-empty-preview')).toBe(true);
  expect([...topics.querySelectorAll('h3')].map(h => h.textContent)).toEqual(['Weight & blood sugar', 'Blood pressure', 'Cholesterol']);
  expect(topics.querySelectorAll('.mh-question-row')).toHaveLength(4);
  for (const row of topics.querySelectorAll('.mh-question-row')) expect(row.parentElement!.children, 'US-62 AC66: each guide is its own card').toHaveLength(1);
  expect(topics.querySelector('input, select, .md-row, .suggestion-card, .mh-head-text-btn')).toBeNull();
  expect(view.queryByRole('dialog')).toBeNull();
  fireEvent.click(button);
  const sheet = view.getByRole('dialog', { name });
  expect(sheet.querySelector('.hr-summary')?.textContent).toBeTruthy();
  fireEvent(sheet, new Event('cancel', { cancelable: true }));
  expect(view.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(button);

  vi.stubGlobal('scrollTo', vi.fn());
  fireEvent.click(view.getByText('How much protein do I need?'));
  const link = view.getByText('Read the full guide');
  fireEvent.click(link);
  fireEvent.click(await within(view.getByRole('dialog')).findByText(/Back/));
  await waitFor(() => expect(document.activeElement).toBe(link));
  fireEvent(view.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
});

it('US-62 AC66 puts each guide beside what it explains, on its topic\'s own colour', async () => {
  const view = await show(RECORDS['a low lab eGFR']);
  const topic = (id: string) => view.container.querySelector<HTMLElement>(`.mh-topic[data-topic="${id}"]`)!;
  const parts = [...topic('weight').children];
  const at = (text: string) => parts.findIndex(part => part.textContent?.includes(text));
  expect(at('What is waist-to-height ratio?')).toBe(parts.findIndex(part => part.matches('.mh-rows-card')) + 1);
  const protein = 'How much protein do I need?';
  expect(at(protein)).toBe(-1);
  fireEvent.click(view.getByText(/^Daily protein:/));
  expect(view.getByText(protein).closest('.suggestion-open')).toBeTruthy();
  expect(view.queryByText('Suggestions')).toBeNull();
  expect(topic('sleep').querySelectorAll('.suggestion-desc')).toHaveLength(2);
  expect(topic('weight').style.backgroundColor).toBe('rgb(243, 232, 251)');
  for (const id of ['bloodPressure', 'bloodTests']) {
    expect(topic(id).style.backgroundColor).toBe('rgb(236, 238, 242)');
    expect(topic(id).querySelector<HTMLElement>('.section-icon')?.style.color).toBe('rgb(255, 59, 48)');
  }
});

it('US-62 AC67 Back closes a question and returns focus to its row', async () => {
  history.replaceState({ host: 1 }, '');
  await seedGuest({});
  const view = render(<HealthTool/>);
  const row = await view.findByRole('button', { name: 'How do I lower my ApoB?' });
  fireEvent.click(row);
  expect(history.state.hrValuePage).toBeTruthy();
  act(() => history.back());
  await waitFor(() => expect(document.activeElement === row).toBe(true));
  expect(view.queryByRole('dialog')).toBeNull();
  expect(history.state).toEqual({ host: 1 });
});

it('US-62 AC69 the screening choice and newly shown date come before advice', async () => {
  const view = await show(() => seedGuest({ sex: 'male', heightCm: 180, birthYear: 1974, birthMonth: 1 }, [['weight', 80]]));
  fireEvent.click(view.getByText('Colorectal'));
  const sheet = view.getByRole('dialog');
  const method = sheet.querySelector('select')!;
  method.focus();
  fireEvent.change(method, { target: { value: 'fit_annual' } });
  expect(document.activeElement === method).toBe(true);
  const date = sheet.querySelector('select#colorectal_last_date');
  expect(date).toBeTruthy();
  expect(date!.compareDocumentPosition(sheet.querySelector('.suggestion-desc')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  sheet.removeAttribute('open');
  fireEvent(sheet, new Event('close'));
  await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
  expect(sheet.isConnected).toBe(false);
});

it('US-62 AC68 Done then another sheet, Cancel and Back leave no extra step or medicine change', async () => {
  history.replaceState({ host: 2 }, '');
  const view = await show(RECORDS['urgent results, both cascades, a supplement']);
  fireEvent.click(view.container.querySelector('.mh-question-row')!);
  fireEvent.click(within(view.getByRole('dialog')).getByText('Done'));
  const row = [...view.container.querySelectorAll('.mh-record-row')].find(el => el.textContent?.startsWith('Statin'))!;
  for (const action of ['Cancel', 'Back']) {
    fireEvent.click(row);
    const sheet = within(view.getByRole('dialog'));
    const status = sheet.getByLabelText('Status') as HTMLSelectElement;
    expect(status.value).toBe('taking');
    fireEvent.change(status, { target: { value: 'notTaking' } });
    await waitFor(() => expect(history.state?.hrValuePage).toBeTruthy());
    if (action === 'Cancel') fireEvent.click(sheet.getByText(action));
    else act(() => history.back());
    await waitFor(() => expect(view.queryByRole('dialog') === null).toBe(true));
    await waitFor(() => expect(history.state).toEqual({ host: 2 }));
  }
});

it('US-62 AC68 reloading a reader inside a sheet returns to the original rows entry', async () => {
  history.replaceState({ host: 3 }, '');
  await seedGuest({});
  const first = render(<HealthTool/>);
  fireEvent.click(await first.findByText('How much protein do I need?'));
  fireEvent.click(first.getByText('Read the full guide'));
  await within(first.getByRole('dialog')).findByText(/Back/);
  first.unmount();
  const again = render(<HealthTool/>);
  await again.findByText('How much protein do I need?');
  await waitFor(() => expect(history.state).toEqual({ host: 3 }));
  expect(again.queryByRole('dialog')).toBeNull();
});
