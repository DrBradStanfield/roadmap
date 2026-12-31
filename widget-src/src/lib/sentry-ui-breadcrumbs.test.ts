// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createElement } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { Sentry, scrubBreadcrumb, scrubEvent } from './sentry';
import { addMeasurement, flushRoadmapStore, getShownErase } from './roadmap-data';
import { seedGuest } from '../testing/health-tool-harness';

vi.mock('./server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('./chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('../components/ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('../components/ChatSection', () => ({ ChatSection: () => null }));
vi.mock('../components/UploadModal', () => ({ UploadModal: () => null }));
import { HealthTool } from '../components/HealthTool';

// US-09 AC7d end to end: real jsdom clicks and keystrokes through the real
// breadcrumbsIntegration, with initSentry's two hooks, out through a capturing
// transport. The sent event may name each element by tag, #id and its
// value-free classes only.
afterEach(async () => {
  cleanup();
  await flushRoadmapStore();
  await Sentry.close();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

/** Sentry as initSentry starts it, sending to `envelopes`. */
function startSentry(envelopes: unknown[]) {
  vi.stubGlobal('crypto', webcrypto);
  Sentry.getCurrentScope().clear();
  Sentry.getIsolationScope().clear();
  Sentry.init({
    dsn: 'https://public@example.invalid/1',
    defaultIntegrations: [Sentry.breadcrumbsIntegration()],
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: scrubEvent,
    transport: () => ({
      send: async envelope => { envelopes.push(envelope); return { statusCode: 200 }; },
      flush: async () => true,
    }),
  });
}

it('sends click and input breadcrumbs without labels, names, values or status classes', async () => {
  const envelopes: unknown[] = [];
  startSentry(envelopes);
  document.body.innerHTML = `
    <div class="bt-review"><label class="bt-replace"><input class="bt-replace-check" type="checkbox"
      aria-label="Replace the saved zinc value 0.4 weird with 0.7 weird"></label></div>
    <div id="annot" data-sentry-component="ReviewRow"><button aria-label="Zinc 0.4 weird">x</button></div>
    <input id="t" class="txt" name="LEAKNAME" title="LEAKTITLE 0.4 weird">
    <div class="stat-card"><span class="stat-status status-urgent" title="Diabetic">Diabetic</span></div>
    <span class="review-doc-type-badge review-doc-type--discharge_summary">Discharge summary</span>
    <svg class="ico" aria-label="SVGLEAK 0.4 weird"><path aria-label="PATHLEAK"></path></svg>
    <div id="host"></div>`;
  const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
  click(document.querySelector('.bt-replace-check')!);
  click(document.querySelector('#annot button')!);
  document.querySelector('#t')!.dispatchEvent(new KeyboardEvent('keypress', { bubbles: true, key: 'a' }));
  click(document.querySelector('.stat-status')!);
  click(document.querySelector('.review-doc-type-badge')!);
  click(document.querySelector('svg path')!);
  const shadow = document.querySelector('#host')!.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<button class="sh" aria-label="SHADOWLEAK 0.4 weird">y</button>';
  click(shadow.querySelector('button')!);
  Sentry.captureException(new Error('x is undefined'), { tags: { area: 'results' } });
  await Sentry.flush();

  expect(envelopes).toHaveLength(1);
  const [, items] = envelopes[0] as [unknown, Array<[unknown, { breadcrumbs?: Sentry.Breadcrumb[] }]>];
  expect(items[0][1].breadcrumbs!.map(({ category, message, data }) => ({ category, message, data }))).toEqual([
    { category: 'ui.click', message: 'body > div.bt-review > label.bt-replace > input.bt-replace-check', data: undefined },
    { category: 'ui.click', message: 'body > div#annot > button', data: undefined },
    { category: 'ui.input', message: 'body > input#t.txt', data: undefined },
    { category: 'ui.click', message: 'body > div.stat-card > span.stat-status', data: undefined },
    { category: 'ui.click', message: 'body > span.review-doc-type-badge', data: undefined },
    { category: 'ui.click', message: 'body > svg > path', data: undefined },
    // A shadow-root click retargets to its host.
    { category: 'ui.click', message: 'body > div#host', data: undefined },
  ]);
  // The bare value 0.4 is checked in what the page supplies (breadcrumbs,
  // tags, exception), not in Sentry's own ids and timestamps, where "0.4" can
  // turn up by chance ("…10.405Z" failed the CI deploy gate, 2026-10-23; a
  // breadcrumb's own epoch timestamp "1792729010.481" did the same locally).
  const [, [[, event]]] = envelopes[0] as [unknown, Array<[unknown, Record<string, unknown>]>];
  const breadcrumbs = (event.breadcrumbs as Array<Record<string, unknown>>).map(({ timestamp: _sentryClock, ...rest }) => rest);
  const supplied = JSON.stringify({ breadcrumbs, tags: event.tags, exception: event.exception });
  expect(supplied, '0.4').not.toContain('0.4');
  const sent = JSON.stringify(envelopes);
  for (const leak of ['weird', 'zinc', 'Zinc', 'LEAK', 'aria-label', 'ReviewRow', 'Diabetic', 'urgent', 'discharge']) {
    expect(sent, leak).not.toContain(leak);
  }
});

// US-74 review P1: a single-topic widget's result status class is scrubbed
// from a click breadcrumb's element path, as the full app's status classes are.
it('drops the widget result status class from a click breadcrumb', () => {
  document.body.innerHTML = '<form class="hr-widget-form"><div class="hr-widget-tile"><div class="hr-widget-status">Elevated</div></div></form>';
  const target = document.querySelector('.hr-widget-status')!;
  const crumb = scrubBreadcrumb({ category: 'ui.click', message: 'x' }, { event: { target } } as never)!;
  expect(crumb.message).toBe('body > form.hr-widget-form > div.hr-widget-tile > div');
  const bare = scrubBreadcrumb({ category: 'ui.click', message: 'form.hr-widget-form > div.hr-widget-status[title="x"]' })!;
  expect(bare.message).toBe('form.hr-widget-form > div');
});

// US-80 AC26: only the drink's card draws this control, and its row depends on the record.
it('drops the drink card control class from a click breadcrumb', () => {
  document.body.innerHTML = '<div class="supplement-product"><button class="supplement-product-confirm">Add</button></div>';
  const target = document.querySelector('button')!;
  const crumb = scrubBreadcrumb({ category: 'ui.click', message: 'x' }, { event: { target } } as never)!;
  expect(crumb.message).toBe('body > div.supplement-product > button');
});

it('US-09 AC7d, US-79 AC29: My health clicks send no finding or value', async () => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  const envelopes: unknown[] = [];
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {} }));
  Element.prototype.scrollIntoView ??= () => {};
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1968, birthMonth: 6, unitSystem: 'si' },
    [['weight', 100], ['systolic_bp', 162], ['diastolic_bp', 101]], [], '2026-10-12');
  await addMeasurement('hba1c', 50, '2026-10-12', getShownErase());
  await flushRoadmapStore();
  startSentry([]); // as the page does before it draws, so Sentry hears each press before the page answers it
  const view = render(createElement(HealthTool));
  const root = view.container;
  await waitFor(() => expect(root.querySelector('.mh-card .suggestion-head')).toBeTruthy());
  // A card is closed to its title (US-73 AC18): opened before the clicks are counted, so its description can be pressed.
  const evidence = root.querySelector('.mh-card .suggestion-head')!;
  fireEvent.click(evidence);
  startSentry(envelopes);
  fireEvent.click(evidence.closest('.mh-card')!.querySelector('.suggestion-desc')!);
  fireEvent.click(evidence);
  fireEvent.click(root.querySelector('.mh-nav-link')!);
  fireEvent.click(root.querySelector('.mh-question-row')!);
  expect(root.querySelector('dialog .hr-library')).toBeTruthy();
  fireEvent.click(root.querySelector('dialog .md-back')!);
  fireEvent.click(root.querySelector('[data-topic="screening"] .mh-record-row')!);
  expect(root.querySelector('dialog .screening-group')).toBeTruthy();
  fireEvent.click(root.querySelector('dialog .md-back')!);
  const alcohol = [...root.querySelectorAll('.suggestion-title-text')].find(t => t.textContent === 'Reduce alcohol intake')!;
  fireEvent.click(alcohol.closest('.suggestion-head')!);
  const dismiss = [...root.querySelectorAll('button')].find(b => b.textContent === 'Dismiss')!;
  expect(dismiss).toBeDefined();
  fireEvent.click(dismiss);
  Sentry.captureException(new Error('x is undefined'), { tags: { area: 'results' } });
  await Sentry.flush();

  expect(envelopes).toHaveLength(1);
  const [, items] = envelopes[0] as [unknown, Array<[unknown, { breadcrumbs?: Sentry.Breadcrumb[] }]>];
  const clicks = items[0][1].breadcrumbs!.filter(b => b.category === 'ui.click').map(b => b.message!);
  expect(clicks).toHaveLength(9);
  for (const path of clicks) {
    expect(path, path).not.toMatch(/hba1c|diabet|pressure|hypert|alcohol|urgent|attention|banner|nav-dot|hr-card|colorectal|prostate|lung|162|101|100|50/i);
  }
  expect(clicks[0]).toMatch(/div#mh-card-\d+-\d+\.mh-card > /);
  expect(clicks[2]).toContain('mh-nav-link');
});

it('US-79 AC22: drops library interactions even when the target is deep inside a section', () => {
  const root = document.createElement('article');
  root.className = 'hr-library';
  const target = root.appendChild(document.createElement('summary'));
  expect(scrubBreadcrumb({ category: 'ui.click' }, { event: { target } })).toBeNull();
  expect(scrubBreadcrumb({ category: 'ui.click', message: 'div.hr-library > button' })).toBeNull();
});

it('US-73 AC31: drops a click on a safety card, whose presence tells a reading or an answer', () => {
  const root = document.createElement('div');
  root.className = 'mh-lead';
  const target = root.appendChild(document.createElement('section')).appendChild(document.createElement('button'));
  expect(scrubBreadcrumb({ category: 'ui.click' }, { event: { target } })).toBeNull();
  expect(scrubBreadcrumb({ category: 'ui.click', message: 'div.mh-lead > section.suggestion-card.suggestion-card--calm > button.suggestion-head' })).toBeNull();
});
