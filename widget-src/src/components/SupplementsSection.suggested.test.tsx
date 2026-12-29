// @vitest-environment jsdom
/**
 * US-80: the suggested supplement list on the web. SupplementsSection draws health-core's list (the record screen's
 * menu, ticked from the rows as saved here): a tick saves or stops a row; a product opens its card; the US overlay
 * decides who sees which list. Synthetic plan cards from the engine, synthetic supplement rows.
 * Also US-61 AC5's market country, kept from the web overlay's tests (ResultsPanel.us-products.test.tsx, deleted
 * with the overlay on the web's cards).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { D3_K2_CLOTTING } from '@roadmap/health-core/card-wording-general';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { supplementMenu, type SupplementMenu } from '@roadmap/health-core/supplement-list';
import { productSupplementMenu, type SupplementListContext } from '@roadmap/health-core/us-products';
import { resolveChatSurface, resolveMarketCountry } from '../lib/host-page';
import { trackProductEvent } from '../lib/server-api';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
afterEach(() => { cleanup(); vi.mocked(trackProductEvent).mockClear(); });

const YEAR = new Date().getFullYear();
const results = calculateHealthResults({ heightCm: 175, sex: 'male', weightKg: 80, birthYear: YEAR - 55 });
const CARDS = results.suggestions;
const menu = (market: string | null, extra: Partial<SupplementListContext> = {}): SupplementMenu =>
  productSupplementMenu(CARDS, { results, market, posture: 'doctor', medium: 'web', drinkWarning: { eGFR: undefined, potassiumMedicine: false }, ...extra }) ?? supplementMenu(CARDS);
const row = (supplementKey: string, supplementName: string, doseValue: number | null = null, doseUnit: string | null = null): ApiSupplement =>
  ({ id: `s-${supplementKey}`, supplementKey, supplementName, doseValue, doseUnit, status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' });

function draw(list: SupplementMenu, supplements: ApiSupplement[] = []) {
  const onSupplementChange = vi.fn();
  const onSupplementDelete = vi.fn();
  const view = render(<SupplementsSection menu={list} supplements={supplements} onSupplementChange={onSupplementChange} onSupplementDelete={onSupplementDelete}/>);
  return { ...view, onSupplementChange, onSupplementDelete };
}
const tick = (title: string) => screen.getByRole('checkbox', { name: title });
const open = (title: RegExp) => fireEvent.click(screen.getByRole('button', { name: title, expanded: false }));

describe('US-80 AC5, AC13: ticks save through the existing save path', () => {
  it('a generic tick saves its key, name and preset dose, once named by its title; an untick stops it', () => {
    const { onSupplementChange, onSupplementDelete } = draw(menu(null));
    fireEvent.click(tick('Creatine'));
    expect(onSupplementChange.mock.calls).toEqual([['creatine', 'Creatine', 5, 'g']]);
    // The usage signal is the name alone.
    expect(vi.mocked(trackProductEvent).mock.calls).toEqual([['supplement_ticked']]);
    cleanup();
    const ticked = draw(menu(null), [row('creatine', 'Creatine', 5, 'g')]);
    expect(tick('Creatine')).toHaveProperty('checked', true);
    fireEvent.click(tick('Creatine'));
    expect(ticked.onSupplementDelete.mock.calls).toEqual([['creatine']]);
    expect(onSupplementDelete).not.toHaveBeenCalled();
  });

  it('a tick sits beside its row\'s open button, neither inside the other, in its own 44px target', () => {
    draw(menu('US'));
    const box = tick('Sleep');
    const head = screen.getByRole('button', { name: /^Sleep/, expanded: false });
    expect([head.contains(box), box.contains(head), box.parentElement!.className, box.parentElement!.contains(head)])
      .toEqual([false, false, 'supplement-tick-target', false]);
  });

  it('a product tick saves the product name and no dose', () => {
    const { onSupplementChange } = draw(menu('US'));
    fireEvent.click(tick('MicroVitamin+ Powder'));
    fireEvent.click(tick('Sleep'));
    // Each product its own key, never a generic choice's: the Sleep product no longer saves "sleep" (2026-12-21 review).
    expect(onSupplementChange.mock.calls).toEqual([['product_microvitamin_plus', 'MicroVitamin+ Powder', null, null], ['product_sleep', 'Sleep', null, null]]);
  });

  it('a ticked generic row keeps today\'s dose box and offers "Which one?", whose name is saved and held in no attribute', () => {
    const { onSupplementChange } = draw(menu(null), [row('magnesium', 'Magnesium', 200, 'mg')]);
    expect((screen.getByRole('textbox', { name: 'Magnesium dose' }) as HTMLInputElement).value).toBe('200');
    expect(screen.queryByRole('button', { name: 'Remove Magnesium' })).toBeNull();
    const which = screen.getByRole('textbox', { name: 'Which one? (optional)' }) as HTMLInputElement;
    expect(which.placeholder).toBe('Brand or product name');
    fireEvent.change(which, { target: { value: '  Brand Q bisglycinate ' } });
    fireEvent.blur(which);
    expect(onSupplementChange.mock.calls).toEqual([['magnesium', 'Brand Q bisglycinate', 200, 'mg']]);
    cleanup();
    const named = draw(menu(null), [row('magnesium', 'Brand Q bisglycinate', 200, 'mg')]);
    expect((screen.getByRole('textbox', { name: 'Which one? (optional)' }) as HTMLInputElement).value).toBe('Brand Q bisglycinate');
    const attributes = [...named.container.querySelectorAll('*')].flatMap(el => [...el.attributes].map(a => a.value));
    expect(attributes.filter(v => v.includes('Brand Q'))).toEqual([]);
  });

  it('the person\'s other supplements show in the list, ticked, with their dose; then the add row; no "About supplements"', () => {
    const { container, onSupplementDelete } = draw(menu(null), [row('custom_beetroot', 'Beetroot', 1, 'g'), row('creatine', 'Creatine', 5, 'g')]);
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Beetroot dose' }) as HTMLInputElement).value).toBe('1');
    fireEvent.click(tick('Beetroot'));
    expect(onSupplementDelete.mock.calls).toEqual([['custom_beetroot']]);
    const add = screen.getByRole('button', { name: /Add another supplement|Add a supplement/ });
    const list = container.querySelector('.supplement-list')!;
    expect(list.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).not.toContain('About supplements');
  });
});

describe('US-80 AC2 to AC4, AC6 to AC8, AC11, AC12, AC14: who sees what', () => {
  it('AC3: a US adult sees the five products, closed to their titles, with no "Read before starting" (owner 2026-12-21)', () => {
    const { container } = draw(menu('US'));
    const titles = [...container.querySelectorAll('.supplement-list > .supplement-row-card .suggestion-title-text')].map(t => t.textContent);
    expect(titles).toEqual(['MicroVitamin+ Powder', 'MicroVitamin Capsules', 'Sleep', 'Omega-3 (WHC UnoCardio X2)', 'Potassium Fiber Drink']);
    expect(container.textContent).not.toContain('Read before starting');
    expect(container.querySelector('.supplement-product')).toBeNull();
  });

  it('owner 2026-12-21: no closed row says "Read before starting": generic rows, "Not in the capsules", nor what\'s inside', () => {
    const generic = draw(menu(null));
    expect(generic.container.textContent).not.toContain('Read before starting');
    cleanup();
    const capsules = draw(menu('US'), [row('product_microvitamin_capsules', 'MicroVitamin Capsules')]);
    expect(screen.getByText('Not in the capsules')).toBeTruthy();
    expect(capsules.container.textContent).not.toContain('Read before starting');
    cleanup();
    const { container } = draw(menu('US'));
    open(/^MicroVitamin\+ Powder/);
    // The nested D3 and K2 and multivitamin rows carry a safety line in their text: closed, they still say nothing of it.
    expect(within(container.querySelector('.supplement-inside') as HTMLElement).getByRole('button', { name: /^Multivitamin-mineral core/ })).toBeTruthy();
    expect(container.textContent).not.toContain('Read before starting');
  });

  it('owner 2026-12-21: an open row measures the theme header for its sticky title; closed from up there, it comes back into view', () => {
    const { container } = draw(menu('US'));
    const card = container.querySelector('.supplement-list > .supplement-row-card') as HTMLElement;
    const scrolled = vi.fn();
    card.scrollIntoView = scrolled;
    open(/^MicroVitamin\+ Powder/);
    expect(card.style.getPropertyValue('--supplement-stick')).toBe('0px');
    // The card's top is far above the screen, its title row stuck: closing brings the row back, not left off screen.
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top: -800 } as DOMRect);
    const head = screen.getByRole('button', { name: /^MicroVitamin\+ Powder/, expanded: true });
    fireEvent.click(head);
    expect([head.getAttribute('aria-expanded'), scrolled.mock.calls]).toEqual(['false', [[{ behavior: 'instant', block: 'start' }]]]);
    // A card closed in place, its top on screen, does not move.
    open(/^MicroVitamin\+ Powder/);
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({ top: 40 } as DOMRect);
    fireEvent.click(screen.getByRole('button', { name: /^MicroVitamin\+ Powder/, expanded: true }));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('AC6: a ticked Powder hides the Capsules row; AC7: a ticked Capsules shows the generic "Not in the capsules" rows', () => {
    draw(menu('US'), [row('product_microvitamin_plus', 'MicroVitamin+ Powder')]);
    expect(screen.queryByRole('checkbox', { name: 'MicroVitamin Capsules' })).toBeNull();
    expect(screen.queryByText('Not in the capsules')).toBeNull();
    cleanup();
    const { container } = draw(menu('US'), [row('product_microvitamin_capsules', 'MicroVitamin Capsules')]);
    expect(screen.queryByRole('checkbox', { name: 'MicroVitamin+ Powder' })).toBeNull();
    const heading = screen.getByText('Not in the capsules');
    // A group label inside the same card as the products, its rows under it, a level below (the iPhone's too).
    expect([heading.tagName, heading.parentElement!.className]).toEqual(['H4', 'suggestion-card suggestion-card--calm supplement-list']);
    const siblings = [...heading.parentElement!.children];
    const group = siblings.slice(siblings.indexOf(heading) + 1);
    expect(group.map(r => r.querySelector('.suggestion-title-text')!.textContent)).toEqual(['Creatine', 'Collagen peptides', 'Fiber']);
    expect(group.map(r => r.querySelector('.suggestion-title')!.tagName)).toEqual(['H5', 'H5', 'H5']);
    expect(group.map(r => r.textContent).join(' ')).not.toMatch(/MicroVitamin/);
    expect(container.querySelectorAll('input[type=checkbox]').length).toBe(7);
  });

  it('AC8: a product opens to its card and its ingredient rows; the opening and the link each count the product alone', () => {
    const { container } = draw(menu('US'));
    open(/^MicroVitamin\+ Powder/);
    const card = container.querySelector('.supplement-product')!;
    expect(card.classList.contains('no-print')).toBe(true);
    expect(card.textContent).toContain('Doses chosen to match the research');
    expect(card.querySelector('.supplement-safety')?.textContent).toBe(D3_K2_CLOTTING);
    expect(card.textContent?.match(/warfarin/gi)).toHaveLength(1);
    expect(card.querySelector('.supplement-inside-title')!.textContent).toBe('What\'s inside, and why');
    // An ingredient with no explainer is a row of the same list, a heading with nothing to open.
    const plain = within(card as HTMLElement).getByRole('heading', { name: 'Acacia fiber, 5 g' });
    expect([plain.closest('.supplement-inside') !== null, within(plain).queryByRole('button')]).toEqual([true, null]);
    expect(vi.mocked(trackProductEvent).mock.calls).toEqual([['suggestion_opened'], ['us_product_shown', { product: 'microvitamin_plus' }]]);
    // An ingredient row opens its US explainer, and the multivitamin core its COSMOS line.
    fireEvent.click(within(card as HTMLElement).getByRole('button', { name: /^Multivitamin-mineral core/ }));
    expect(card.textContent).toContain('COSMOS tested a standard multivitamin (Centrum Silver), not MicroVitamin+.');
    expect(card.textContent).not.toContain('global cognition');
    expect(card.textContent).toContain('If you take Warfarin (Coumadin, Marevan)');
    fireEvent.click(within(card as HTMLElement).getByRole('button', { name: /^Vitamin D3/ }));
    expect(card.textContent).toContain('Vitamin K2 can affect blood clotting');
    const link = within(card as HTMLElement).getByRole('link', { name: 'See MicroVitamin+' });
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual(['https://microvitamin.com/products/microvitamin-plus?utm_source=health-tool&utm_medium=web', '_blank']);
    vi.mocked(trackProductEvent).mockClear();
    fireEvent.click(link);
    expect(vi.mocked(trackProductEvent).mock.calls).toEqual([['us_product_link_clicked', { product: 'microvitamin_plus' }]]);
  });

  it('AC8: Capsules links each fact under its ingredient note', () => {
    const { container } = draw(menu('US'));
    open(/^MicroVitamin Capsules/);
    expect(container.querySelector('.supplement-product-points')).toBeNull();
    for (const [title, fact, source] of [
      ['', 'CDP-choline 500 mg gives', 'Wallace & Fulgoni'],
      ['Multivitamin-mineral core', 'No vitamin A or E.', 'Bjelakovic'],
      ['TMG, 500 mg', 'The exercise trials', 'Cholewa'],
    ]) {
      if (title) open(new RegExp('^' + title));
      const note = screen.getByText(new RegExp(fact)).closest('.supplement-inside-note')!;
      expect(note.nextElementSibling?.querySelector('a')?.textContent).toContain(source);
    }
  });

  it('AC3: the former WHC name stays ticked without a typed brand', () => {
    const { container } = draw(menu('US'), [row('product_omega3_whc', 'WHC UnoCardio 1000')]);
    expect(tick('Omega-3 (WHC UnoCardio X2)')).toHaveProperty('checked', true);
    expect(container.textContent).not.toContain('UnoCardio 1000');
    expect(screen.queryByRole('textbox', { name: /Which one/ })).toBeNull();
  });

  it('AC12: omega-3 shows the Amazon link and the commission line on the web; the brand posture shows the criteria and no Dr Brad', () => {
    const { container } = draw(menu('US'));
    open(/^Omega-3 \(WHC UnoCardio X2\)/);
    expect(screen.getByRole('link', { name: 'WHC UnoCardio X2 on Amazon' }).getAttribute('href')).toBe('https://link.amazon/B06OUNXbD');
    expect(container.textContent).toContain('Brad earns a small commission through this Amazon link.');
    cleanup();
    const brand = draw(menu('US', { posture: 'brand' }));
    open(/^Omega-3 \(EPA and DHA\)/);
    expect(brand.container.textContent).toContain('Choose a fish oil that lists the EPA and DHA in each serving.');
    expect(brand.container.textContent).not.toMatch(/UnoCardio|amzn|Dr Brad thinks/);
  });

  it('AC4: outside the US the drink shows its warning in full and links its own store; New Zealand has none', () => {
    const { container } = draw(menu('AU'));
    open(/^Potassium Fiber Drink/);
    expect(container.textContent).toContain('Talk to your doctor before using this product if you have kidney disease, if you have been told to limit potassium, or if you take an angiotensin converting enzyme inhibitor (often called an ACE inhibitor), an angiotensin receptor blocker, a potassium-sparing diuretic, or any other potassium supplement. Not for children. Keep out of reach of children. If you are pregnant or breastfeeding, ask your doctor first.');
    // AC27: the drink's link is the plain page, with no UTM tag.
    expect(screen.getByRole('link', { name: 'See the drink' }).getAttribute('href')).toBe('https://potassiumfiber.com');
    cleanup();
    draw(menu('NZ'));
    expect(screen.queryByRole('checkbox', { name: 'Potassium Fiber Drink' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Daily multivitamin-mineral' })).toBeTruthy();
  });

  it('AC14: the ownership line sits once under the US list and is never printed; none under the generic list', () => {
    const { container } = draw(menu('US'));
    const lines = [...container.querySelectorAll('.us-ownership')];
    expect(lines.map(l => [l.textContent, l.classList.contains('no-print')])).toEqual([[
      'Brad Stanfield founded and owns the company that sells MicroVitamin+, MicroVitamin, Sleep and the Potassium Fiber Drink, and profits from their sale.', true]]);
    // The FDA line is the iPhone's (owner's ruling G1): the site footer has it.
    expect(container.textContent).not.toContain('Food and Drug Administration');
    cleanup();
    expect(draw(menu(null)).container.querySelector('.us-ownership')).toBeNull();
  });
});

describe('US-80 AC19, AC21, AC22: an opened product card\'s photo, safety text and link', () => {
  it('AC22, AC19 as amended 2026-12-30: the photo sits left of the headline and sub-line, decorative; Powder shows its caution below it', () => {
    const { container } = draw(menu('US'));
    open(/^MicroVitamin\+ Powder/);
    const card = container.querySelector('.supplement-product')!;
    const [head] = [...card.children];
    expect([...head.children].map(c => c.className)).toEqual(['supplement-product-photo', 'supplement-product-head-text']);
    const img = head.querySelector('img')!;
    expect([img.getAttribute('alt'), img.getAttribute('width'), img.getAttribute('height')]).toEqual(['', '104', '104']);
    expect(img.getAttribute('src')).toMatch(/\/supplement-powder\.png$/);
    expect(head.querySelector('.supplement-product-head-text')!.textContent).toMatch(/^Doses chosen to match the research/);
    expect(card.querySelector('.supplement-safety')?.textContent).toBe(D3_K2_CLOTTING);
    // "What's inside, and why" heads its rows: h5 over h6 rows, under the h4 product title.
    const inside = card.querySelector('.supplement-inside-title')!;
    expect([inside.tagName, ...[...card.querySelectorAll('.supplement-inside .suggestion-title')].map(t => t.tagName)].every((t, i) => t === (i ? 'H6' : 'H5'))).toBe(true);
    // A row with nothing to open is no button and has no chevron; a row that opens has both.
    const plain = [...card.querySelectorAll('.supplement-inside-plain')];
    expect(plain.map(p => [p.textContent, p.querySelector('button, .mh-chevron')])).toEqual([['Acacia fiber, 5 g', null], ['CDP-choline, 500 mg', null]]);
    expect(card.querySelector('.supplement-inside .suggestion-head .mh-chevron')).not.toBeNull();
  });

  it('with no headline the photo sits beside the card\'s lines under the warning (the drink), else beside the safety text (Omega-3)', () => {
    const { container } = draw(menu('US'));
    open(/^Omega-3/);
    expect(container.querySelector('.supplement-product-head-text')!.textContent).toMatch(/^If you have atrial fibrillation/);
    cleanup();
    const drink = draw(menu('US'));
    open(/^Potassium Fiber Drink/);
    const [first, head] = [...drink.container.querySelector('.supplement-product')!.children];
    expect([first.className, first.textContent]).toEqual(['supplement-safety', expect.stringMatching(/^Contains 500 mg of added potassium/)]);
    expect(head.querySelector('.supplement-product-head-text')!.textContent).toMatch(/^Each scoop has 8 g of fiber/);
  });

  it('AC19: the drink\'s warning is drawn once, first; Sleep has no safety text', () => {
    const { container } = draw(menu('US'));
    open(/^Potassium Fiber Drink/);
    const safety = [...container.querySelectorAll('.supplement-safety')].map(e => e.textContent);
    expect(safety).toEqual([expect.stringMatching(/^Contains 500 mg of added potassium per serving/)]);
    expect(container.textContent!.split('Contains 500 mg of added potassium').length).toBe(2);
    cleanup();
    const sleep = draw(menu('US'));
    open(/^Sleep/);
    expect(sleep.container.querySelector('.supplement-safety')).toBeNull();
  });

  it('AC21: a link to a host off the list is not drawn; AC22: a photo name that is a path or a site draws no photo', () => {
    const base = menu('US');
    const powder = base.rows[0];
    const bad = { ...base, rows: [{ ...powder, product: { ...powder.product!, image: 'https://evil.example/x.png', link: { label: 'See MicroVitamin+', url: 'https://microvitamin.com.evil.example/' } } }] };
    const { container } = draw(bad);
    open(/^MicroVitamin\+ Powder/);
    expect(screen.queryByRole('link', { name: 'See MicroVitamin+' })).toBeNull();
    expect(container.querySelector('.supplement-product-photo')).toBeNull();
  });
});

describe('US-61 AC5, US-80 AC2 and AC12: the market country and the posture from the app block', () => {
  const root = (attrs: Record<string, string>) => {
    const el = document.createElement('div');
    Object.assign(el.dataset, attrs);
    return el;
  };
  it('takes a two-letter code and ignores anything else', () => {
    expect(resolveMarketCountry(root({ country: 'US' }))).toBe('US');
    expect(resolveMarketCountry(root({ country: ' us ' }))).toBe('US');
    for (const bad of ['', 'USA', 'U', '12', '<US>', 'U S']) expect(resolveMarketCountry(root({ country: bad }))).toBeNull();
    expect(resolveMarketCountry(root({}))).toBeNull();
    expect(resolveMarketCountry(null)).toBeNull();
  });

  it('the app block passes Shopify\'s market country and the shop\'s posture to the widget root', () => {
    const liquid = readFileSync(resolve(__dirname, '../../../extensions/health-tool-widget/blocks/app-block.liquid'), 'utf8');
    const rootTag = liquid.slice(liquid.indexOf('id="health-tool-root"'));
    const tag = rootTag.slice(0, rootTag.indexOf('\n>'));
    expect(tag).toContain('data-country="{{ localization.country.iso_code | escape }}"');
    expect(tag).toContain('data-surface="{{ shop.metafields.health_roadmap.chat_surface | default: \'doctor\' | escape }}"');
    expect(resolveChatSurface(root({ surface: 'brand' }))).toBe('brand');
    expect(resolveChatSurface(root({}))).toBe('doctor');
  });
});

describe('US-80 AC24: the drink is added from inside its card, once its warning is in view', () => {
  it('a tick on the closed drink row opens its card and saves nothing; the card\'s control adds it; unticking works from the row', () => {
    const { onSupplementChange, onSupplementDelete } = draw(menu('US'));
    fireEvent.click(tick('Potassium Fiber Drink'));
    expect(onSupplementChange).not.toHaveBeenCalled();
    expect(tick('Potassium Fiber Drink')).toHaveProperty('checked', false);
    const add = screen.getByRole('button', { name: 'Add to my supplements' });
    expect(document.activeElement).toBe(add);
    // The control names the warning it follows, read first in the card.
    expect(document.getElementById(add.getAttribute('aria-describedby')!)!.textContent).toMatch(/^Contains 500 mg of added potassium/);
    fireEvent.click(add);
    expect(onSupplementChange.mock.calls).toEqual([['product_potassium_fiber_drink', 'Potassium Fiber Drink', null, null]]);
    cleanup();
    const ticked = draw(menu('US'), [row('product_potassium_fiber_drink', 'Potassium Fiber Drink')]);
    open(/^Potassium Fiber Drink/);
    expect(screen.queryByRole('button', { name: 'Add to my supplements' })).toBeNull();
    fireEvent.click(tick('Potassium Fiber Drink'));
    expect(ticked.onSupplementDelete.mock.calls).toEqual([['product_potassium_fiber_drink']]);
    expect(onSupplementDelete).not.toHaveBeenCalled();
  });
});

describe('US-80 AC26: the drink depends on the record, so it sends no usage event', () => {
  it('opening its card, clicking its link and adding it send nothing', () => {
    for (const market of ['US', 'AU']) {
      const { onSupplementChange } = draw(menu(market));
      open(/^Potassium Fiber Drink/);
      fireEvent.click(screen.getByRole('link', { name: /See the drink/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Add to my supplements' }));
      expect(onSupplementChange, market).toHaveBeenCalledTimes(1);
      expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name !== 'suggestion_opened'), market).toEqual([]);
      cleanup();
      vi.mocked(trackProductEvent).mockClear();
    }
  });

  it('a recorded eGFR below 45 leaves the row out; a drink already taken shows as the person\'s own, with no card', () => {
    draw(menu('US', { drinkWarning: { eGFR: 30, potassiumMedicine: false } }), [row('product_potassium_fiber_drink', 'Potassium Fiber Drink')]);
    expect(screen.queryByRole('button', { name: /^Potassium Fiber Drink/ })).toBeNull();
    expect(tick('Potassium Fiber Drink')).toHaveProperty('checked', true);
    expect(screen.queryByText(/^Contains 500 mg of added potassium/)).toBeNull();
    expect(screen.queryByRole('link', { name: /See the drink/ })).toBeNull();
  });

  it('AC27: a recorded medicine the warning names leaves the row out, with nothing said of why; a drink already taken shows as the person\'s own', () => {
    const { container } = draw(menu('US', { drinkWarning: { eGFR: undefined, potassiumMedicine: true } }), [row('product_potassium_fiber_drink', 'Potassium Fiber Drink')]);
    expect(screen.queryByRole('button', { name: /^Potassium Fiber Drink/ })).toBeNull();
    expect(tick('Potassium Fiber Drink')).toHaveProperty('checked', true);
    expect(container.textContent).not.toMatch(/ACE inhibitor|kidney|medicine/i);
    cleanup();
    draw(menu('US'));
    open(/^Potassium Fiber Drink/);
    expect(screen.getByRole('link', { name: 'See the drink' }).getAttribute('href')).toBe('https://microvitamin.com/products/potassium-fiber-drink');
  });
});

describe('US-80 AC25: an older typed entry ticks the row it names', () => {
  it('a typed "Taurine" shows the Taurine row ticked, once, and an untick stops that entry', () => {
    const { container, onSupplementDelete } = draw(menu(null), [row('custom_taurine', 'Taurine', 1, 'g')]);
    expect(tick('Taurine')).toHaveProperty('checked', true);
    expect(container.querySelectorAll('.supplement-name:not([hidden])').length).toBe(0);
    expect((screen.getByRole('textbox', { name: 'Taurine dose' }) as HTMLInputElement).value).toBe('1');
    fireEvent.click(tick('Taurine'));
    expect(onSupplementDelete.mock.calls).toEqual([['custom_taurine']]);
  });
});

describe('US-80: the web\'s review fixes of 2026-12-21', () => {
  it('"Which one?" saves on Return as on a blur, once', () => {
    const { onSupplementChange } = draw(menu(null), [row('magnesium', 'Magnesium', 200, 'mg')]);
    const which = screen.getByRole('textbox', { name: 'Which one? (optional)' });
    fireEvent.change(which, { target: { value: 'Brand Q' } });
    fireEvent.keyDown(which, { key: 'Enter' });
    fireEvent.blur(which);
    expect(onSupplementChange.mock.calls).toEqual([['magnesium', 'Brand Q', 200, 'mg']]);
  });

  it('unticking one of the person\'s own supplements moves the focus to the next tick, or to "Add a supplement"', () => {
    const supplements = [row('custom_beetroot', 'Beetroot'), row('custom_kale', 'Kale')];
    const { rerender, onSupplementChange, onSupplementDelete } = draw(menu(null), supplements);
    onSupplementDelete.mockImplementation((key: string) => rerender(<SupplementsSection menu={menu(null)} supplements={supplements.filter(s => s.supplementKey !== key)} onSupplementChange={onSupplementChange} onSupplementDelete={onSupplementDelete}/>));
    fireEvent.click(tick('Beetroot'));
    expect(document.activeElement).toBe(tick('Kale'));
    supplements.splice(0, 1);
    fireEvent.click(tick('Kale'));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Add a supplement|Add another supplement/ }));
  });

  it('an open row\'s sticky title follows a theme header that hides and comes back, measured on the header\'s change', async () => {
    const header = document.createElement('div');
    header.className = 'section-header';
    document.body.prepend(header);
    try {
      const { container } = draw(menu('US'));
      const card = container.querySelector('.supplement-list > .supplement-row-card') as HTMLElement;
      open(/^MicroVitamin\+ Powder/);
      card.style.setProperty('--supplement-stick', '99px');
      header.className = 'section-header shopify-section-header-hidden';
      await new Promise(r => setTimeout(r, 0));
      expect(card.style.getPropertyValue('--supplement-stick')).toBe('0px');
    } finally {
      header.remove();
    }
  });
});
