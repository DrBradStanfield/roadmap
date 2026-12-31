// @vitest-environment jsdom
// US-73 AC31: the safety cards, above every topic of My health. Synthetic records only.
import { useLayoutEffect } from 'react';
import { SafetyCards } from './SafetyCards';
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { flushRoadmapStore, getShownErase, saveScreening } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { seedGuest, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { HealthTool } from './HealthTool';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

useHealthToolLifecycle();

const CRISIS = 'Blood pressure in the crisis range';
const BLEEDING = 'Report abnormal uterine bleeding';

async function show(pressure: [number, number], { bleeding = false, heightCm = 165 as number | undefined } = {}) {
  await seedGuest({ sex: 'female', heightCm, birthYear: 1970, birthMonth: 3, unitSystem: 'si' },
    [['weight', 70], ['systolic_bp', pressure[0]], ['diastolic_bp', pressure[1]]], [], '2026-10-12');
  if (bleeding) await saveScreening('endometrial_abnormal_bleeding', 'yes_need_to_report', getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool/>);
  await waitFor(() => expect(view.container.querySelector('.mh-header')).not.toBeNull());
  await waitFor(() => expect(view.container.querySelector('.md-row')).not.toBeNull());
  const regions = view.queryAllByRole('region').filter((el) => !!el.closest('.mh-lead'));
  return { view, regions, titles: regions.map((el) => within(el).getByRole('heading', { level: 3 }).textContent) };
}

it('draws both under the page title and above the first topic, each once, with its words', async () => {
  const { view, regions, titles } = await show([186, 122], { bleeding: true });
  expect(titles).toEqual([CRISIS, BLEEDING]);
  expect(within(regions[0]).getByText('Reading from 12 October 2026')).toBeTruthy();
  expect(within(regions[1]).queryByText(/^Reading from/)).toBeNull();
  expect(view.getAllByText(CRISIS)).toHaveLength(1);
  expect(view.getAllByText(BLEEDING)).toHaveLength(1);
  const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after(view.container.querySelector('.mh-header')!, regions[0])).toBe(true);
  expect(after(regions[1], view.container.querySelector('.mh-topic')!)).toBe(true);
  for (const link of view.container.querySelectorAll('.mh-nav-link')) expect(after(regions[1], link)).toBe(true);
  expect(within(regions[0]).getByText('Urgent')).toBeTruthy();
  expect(within(regions[0]).getByText(/^Your BP of 186\/122 mmHg is dangerously high\./)).toBeTruthy();
});

it('draws the crisis card with no height, when there is no plan', async () => {
  const { titles } = await show([186, 122], { heightCm: undefined });
  expect(titles).toEqual([CRISIS]);
});

it('draws nothing under the threshold, and no empty box', async () => {
  const { view, titles } = await show([179, 119]);
  expect(titles).toEqual([]);
  expect(view.container.querySelector('.mh-lead')).toBeNull();
});

it('opens to the reason and sources, and the event names no card', async () => {
  const { regions } = await show([186, 122]);
  const button = within(regions[0]).getByRole('button');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  vi.mocked(trackProductEvent).mockClear();
  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(within(regions[0]).getAllByRole('link').length).toBeGreaterThan(0);
  expect(vi.mocked(trackProductEvent).mock.calls).toEqual([['suggestion_opened']]);
});

it('no class, id or attribute in or around the cards says what they are, because Clarity records those unmasked', async () => {
  const { view, regions } = await show([186, 122], { bleeding: true });
  for (const region of regions) fireEvent.click(within(region).getByRole('button'));
  const lead = view.container.querySelector('.mh-lead')!;
  const near: Element[] = [lead, ...lead.querySelectorAll('*'), ...lead.parentElement!.children];
  for (let el = lead.parentElement; el; el = el.parentElement) near.push(el);
  expect(lead.querySelectorAll('a').length).toBeGreaterThan(0);
  for (const el of near) {
    // A source link's address is recorded when it is tapped (US-73 AC31, limits).
    for (const { name, value } of [...el.attributes].filter((a) => a.name !== 'href')) {
      expect(`${name}=${value}`).not.toMatch(/safety|alert|urgent|crisis|bleed|bp-|screening|endometrial|warning|danger|error/i);
    }
  }
});

afterEach(() => vi.unstubAllGlobals());

const card = { id: 'one', category: 'general', priority: 'urgent', title: 'One', description: 'Text' } as const;

it('US-73 AC31 stops once before the parent layout effect, even after a remount', () => {
  const calls: string[] = [];
  const clarity = vi.fn((command: string) => calls.push(command));
  vi.stubGlobal('clarity', clarity);
  function Page({ visible }: { visible: boolean }) {
    useLayoutEffect(() => { if (document.querySelector('.mh-lead')) calls.push('layout'); });
    return <SafetyCards cards={visible ? [card] : []}/>;
  }
  const page = render(<Page visible={false}/>);
  expect(calls).toEqual([]);
  page.rerender(<Page visible/>);
  page.unmount();
  render(<Page visible/>);
  expect(calls).toEqual(['stop', 'layout', 'layout']);
  expect(clarity.mock.calls).toEqual([['stop']]);
});

it.each([false, true])('US-73 AC31 blocks a late start with a pending loader %s', (pending) => {
  const queue: string[] = [];
  vi.stubGlobal('clarity', pending ? Object.assign((command: string) => queue.push(command), { q: queue }) : undefined);
  render(<SafetyCards cards={[card]}/>).unmount();
  const late = vi.fn();
  const page = window as unknown as { clarity: ((command: string) => void) & { q?: string[] } };
  page.clarity.q ??= [];
  page.clarity.q.unshift('start');
  const pendingCommands = page.clarity.q;
  page.clarity = late;
  pendingCommands.forEach(late);
  page.clarity('start');
  expect(late).not.toHaveBeenCalled();
});

it('US-73 AC31: Next step has its own tint and no name of its topic in the markup', () => {
  const view = render(<SafetyCards cards={[{ ...card, priority: 'attention' }]}/>);
  expect(view.getByText('Next step')).toBeTruthy();
  const region = view.getByRole('region');
  expect(region.className).toContain('mh-lead-second');
  const names = [region, ...region.querySelectorAll('*')].map((el) => el.getAttribute('class') ?? '').join(' ');
  expect(names).not.toMatch(/kidney|egfr|attention|warn/i);
  view.rerender(<SafetyCards cards={[card]}/>);
  expect(view.getByRole('region').className).not.toContain('mh-lead-second');
});
