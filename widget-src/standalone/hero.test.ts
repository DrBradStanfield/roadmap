// @vitest-environment jsdom
// US-20 AC3: on phones the hero is one compact row (small round photo left of
// the headline, one short line), and the Shopify block and the Pages page carry
// the same hero. Measured layout (heights, overflow) is checked in a browser;
// this pins the markup and the rules that produce it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderAppBlock } from '../shopify-dev/storefront';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');
const flat = (text: string) => text.replace(/\s+/g, ' ');
const hero = (html: string) => {
  const header = /<header class="hr-hero">[\s\S]*?<\/header>/.exec(html);
  expect(header).not.toBeNull();
  // The image source and intrinsic size differ by host (CDN vs local file).
  return flat(header![0]).replace(/ (src|width|height)="[^"]*"/g, '');
};
const liquid = read('../../extensions/health-tool-widget/blocks/app-block.liquid');
const page = read('index.html');
const phone = (css: string) => {
  const start = css.indexOf('@media (max-width: 700px) {');
  expect(start).toBeGreaterThan(-1);
  let depth = 0, end = start;
  do { if (css[end] === '{') depth++; else if (css[end] === '}') depth--; end++; }
  while (depth > 0 || css[end - 1] !== '}');
  return flat(css.slice(start, end));
};

const PHONE_RULES = [
  '.hr-hero { flex-direction: row-reverse; gap: 12px; }',
  '.hr-hero-img { width: 56px; height: 56px; border-radius: 50%; object-fit: cover; }',
  '.hr-hero-long { display: none; }',
  '.hr-hero-short { display: inline; }',
];

describe('US-20 AC3 — compact phone hero', () => {
  it('the Shopify block and the Pages page carry the same hero', () => {
    expect(hero(liquid)).toBe(hero(page));
  });

  it('keeps the full paragraph for desktop and adds the short phone line', () => {
    const h = hero(page);
    expect(h).toContain('<h1>Get Your Personalized Health Plan</h1>');
    expect(h).toContain('<span class="hr-hero-long">Enter your health information below');
    expect(h).toContain('<span class="hr-hero-short">Personalized suggestions to discuss with your doctor.</span>');
    expect(h).toContain('alt="Dr Brad Stanfield"');
    expect(h).toContain('loading="eager"');
  });

  it('standalone.css: short line hidden by default; phones get a row with a 56px round photo and only the short line', () => {
    const css = read('standalone.css');
    expect(flat(css)).toContain('.hr-hero-short { display: none; }');
    const block = phone(css);
    for (const rule of PHONE_RULES) expect(block).toContain(rule);
  });

  it('index.html inline first-paint rules match, so the phone hero never paints stacked first', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(page)![1];
    expect(flat(style)).toContain('.hr-hero-short { display: none; }');
    const inline = phone(style);
    const css = phone(read('standalone.css'));
    for (const rule of PHONE_RULES) {
      expect(inline).toContain(rule);
      expect(css).toContain(rule);
    }
  });
});

it('US-20 AC11 — brand phones show the one existing heading without a photo on first paint and My health only', () => {
  const html = renderAppBlock(liquid, { skipEmailGate: false, country: 'US', entry: '/app.js' });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.querySelectorAll('h1')).toHaveLength(1);
  const css = phone(read('standalone.css'));
  const brand = '.hr-hero:has(+ #health-tool-root[data-surface="brand"])';
  const show = `html:not([data-hr-tab="chat"], [data-hr-tab="account"]) ${brand}`;
  expect(css).toContain(`${show} { display: flex !important; }`);
  expect(css).toContain(`${brand} .hr-hero-img { display: none; }`);
  expect(css).toContain(`${brand} h1 { font-family: inherit; font-weight: 700; letter-spacing: normal; }`);
  expect(doc.querySelector(brand)).toBeNull();
  doc.getElementById('health-tool-root')!.dataset.surface = 'brand';
  const header = doc.querySelector('.hr-hero')!;
  expect(header.matches(show)).toBe(true);
  for (const tab of ['health', 'chat', 'account']) {
    doc.documentElement.dataset.hrTab = tab;
    expect(header.matches(show)).toBe(tab === 'health');
  }
});

// US-20 AC10: on the Pages page a short My health keeps the tab bar at the screen's foot. The rule
// is keyed to a body class only index.html carries, so the Shopify block, inside a theme page with
// its footer below, never grows. Measured in WebKit at 320 and 375px; this pins the hook and rules.
describe('US-20 AC10 — the tab bar at the foot of a short Pages page', () => {
  const block = (css: string) => {
    const start = css.indexOf('@media (max-width: 768px) {\n  body.hr-pages');
    expect(start).toBeGreaterThan(-1);
    return flat(css.slice(start, css.indexOf('\n}\n', start) + 2));
  };

  it('only the Pages page carries the body class', () => {
    expect(page).toContain('<body class="hr-pages">');
    expect(liquid).not.toContain('hr-pages');
  });

  it('on a phone the page is a screen tall, dvh after its vh fallback, and the bar sits at its foot', () => {
    const css = block(read('standalone.css'));
    expect(css).toContain('min-height: calc(100vh - 8px); min-height: calc(100dvh - 8px);');
    expect(css).toContain('body.hr-pages #health-tool-root, body.hr-pages #health-tool-root > .health-tool { flex: 1 0 auto; display: flex; flex-direction: column; }');
    expect(css).toContain('body.hr-pages .hr-tabbar { margin-top: auto; }');
    // Every rule in the block is scoped to the Pages page.
    for (const selector of css.match(/[^{}]+(?=\{)/g)!.slice(1)) expect(selector.trim()).toMatch(/^body\.hr-pages/);
  });
});
