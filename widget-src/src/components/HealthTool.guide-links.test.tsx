// @vitest-environment jsdom
import { beforeAll, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { aboutPage, guideLink } from '@roadmap/health-core/library/links';
import { libraryIndex } from '@roadmap/health-core/library/catalogue';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { RECORDS, show, rowNamed } from './HealthTool.my-health.test-helpers';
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

it('US-79 AC32 opens the shared answer at every card, screening and export', async () => {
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
    if (name === 'a known minor') await check(view.container.querySelector('.mh-pdf')!, guideLink('record', 'export'));
    if (name.startsWith('a woman')) await check(view.getByText('Measure your waist circumference').closest('.mh-card')!, aboutPage('waist'));
    for (const card of screen.plan.questions?.cards ?? []) {
      fireEvent.click(view.getByText(card.label));
      const sheet = view.container.querySelector('dialog.mh-sheet')!;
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
