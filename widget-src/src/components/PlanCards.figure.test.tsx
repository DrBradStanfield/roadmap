// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { planSections } from '@roadmap/health-core/plan-sections';
import { recordLipidDietCard } from '@roadmap/health-core/suggestions-lifestyle-always';
import { CARD_FIGURES } from '@roadmap/health-core/library/figures/cards';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { FigureFrame } from './library/FigureStage';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));

const drawn = CARD_FIGURES.get('lipid-diet')!;
const [suggestion] = planSections([recordLipidDietCard()])[0].cards[0].suggestions;
const title = () => screen.getByRole('button', { name: /^Foods that lower cholesterol/ });

let intersect: (visible: boolean) => void;
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { intersect = visible => cb([{ isIntersecting: visible }]); }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.doUnmock('./library/LibraryReader');
  vi.resetModules();
});

async function card() {
  const { SuggestionCard } = await import('./PlanCards');
  return render(<SuggestionCard suggestion={suggestion}/>);
}

it('US-77 AC53 the card draws only when open, with its legend, its steps in order and its whole advice', async () => {
  const view = await card();
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.click(title());
  expect(await screen.findByRole('img', { name: 'Illustration' })).toBeTruthy();
  const legend = screen.getByRole('list', { name: 'Key' });
  expect([...view.container.querySelectorAll('.suggestion-desc, ol, .hr-figure, .hr-legend')].map(e => e.tagName))
    .toEqual(['P', 'OL', 'DIV', legend.tagName]);
  expect([...legend.children].map(li => li.textContent)).toEqual(drawn.legend.map(mark => mark.label));
  expect([...view.container.querySelectorAll('ol li')].map(li => li.textContent)).toEqual(drawn.steps);
  expect(view.container.querySelector('.suggestion-desc')!.textContent).toBe(recordLipidDietCard().description);
  fireEvent.click(title());
  expect(screen.queryByRole('img')).toBeNull();
});

it('US-77 AC53 the play waits until the open card is on screen, and marks the first step', async () => {
  await card();
  fireEvent.click(title());
  await screen.findByRole('img');
  expect(screen.queryByRole('button', { current: 'step' })).toBeNull();
  act(() => intersect(true));
  expect(screen.getByRole('button', { current: 'step' }).textContent).toBe(drawn.steps[0]);
});

it('US-77 AC53 reduced motion shows the finished drawing and plays nothing', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  await card();
  fireEvent.click(title());
  const layers = (root: Element) => [...root.querySelectorAll('[data-layer^="bile-"], [data-layer^="made-"]')].map(l => l.getAttribute('transform'));
  const shown = layers(await screen.findByRole('img'));
  const still = render(<FigureFrame scene={scenes.get(drawn.figure)!} t={1}/>);
  expect(shown.length).toBeGreaterThan(0);
  expect(shown).toEqual(layers(still.container));
  expect(screen.queryByRole('button', { name: 'Illustration, Pause the animation' })).toBeNull();
  expect(requestAnimationFrame).not.toHaveBeenCalled();
});

it('US-77 AC53 a drawing that cannot load leaves every word of the card', async () => {
  vi.resetModules();
  vi.doMock('./library/LibraryReader', () => { throw new Error('offline'); });
  const view = await card();
  fireEvent.click(title());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(screen.queryByRole('img')).toBeNull();
  expect(view.container.querySelector('.hr-reserved, .hr-figure, .hr-legend')).toBeNull();
  expect([...view.container.querySelectorAll('ol li')].map(li => li.textContent)).toEqual(drawn.steps);
  expect(view.container.querySelector('.suggestion-desc')!.textContent).toBe(recordLipidDietCard().description);
});

it('US-77 AC53 while the drawing loads its box and legend row are held above the steps, unheard', async () => {
  const view = await card();
  fireEvent.click(title());
  const held = view.container.querySelector<HTMLElement>('.hr-reserved')!;
  expect(held.getAttribute('aria-hidden')).toBe('true');
  expect(held.querySelector<HTMLElement>('.hr-figure')!.style.aspectRatio).toBe(scenes.get(drawn.figure)!.aspect + ' / 1');
  expect([...held.querySelectorAll('.hr-legend li')].map(li => li.textContent)).toEqual(drawn.legend.map(mark => mark.label));
  expect(held.previousElementSibling!.matches('ol')).toBe(true);
  await screen.findByRole('img');
  expect(view.container.querySelector('.hr-reserved')).toBeNull();
});

it('US-77 AC53 a step tapped during the play shows its frame at once', async () => {
  const view = await card();
  fireEvent.click(title());
  const svg = await screen.findByRole('img');
  act(() => intersect(true));
  const step = screen.getByRole('button', { name: drawn.steps[2] });
  fireEvent.click(step);
  const scene = scenes.get(drawn.figure)!;
  const layers = (root: Element) => [...root.querySelectorAll('[data-layer]')].map(l => [l.getAttribute('data-layer'), l.getAttribute('transform'), l.getAttribute('opacity')]);
  expect(layers(svg)).toEqual(layers(render(<FigureFrame scene={scene} t={scene.segmentEnds[2]}/>).container));
  expect(view.getByRole('button', { pressed: true })).toBe(step);
  expect(screen.getByRole('button', { name: 'Illustration, Pause the animation' })).toBeTruthy();
});
