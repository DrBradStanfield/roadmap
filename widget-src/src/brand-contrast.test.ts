/**
 * Web redesign phase 1 (docs/drafts/web-redesign.md §1): the two greens.
 * #00a38b is the brand, for marks only; green text, links and buttons with a
 * white label use the deeper --color-brand-text. Ratios are computed from the
 * values in styles.css, so a hex edit that drops below 4.5:1 fails here.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STYLES_TEXT } from './testing/styles-text';

const css = STYLES_TEXT;
const standaloneCss = readFileSync(resolve(__dirname, '../standalone/standalone.css'), 'utf8');
/** The field controls styles.css imports first (and the widget bundle carries, scoped). */
const fieldsCss = readFileSync(resolve(__dirname, 'components/fields.css'), 'utf8');

function token(name: string): string {
  const root = /:root\s*\{([^}]*)\}/.exec(css)![1];
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`).exec(root);
  if (!m) throw new Error(`--${name} is not a hex colour in :root`);
  return m[1];
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE = '#ffffff';
/** The iPhone's grouped background, which the redesign brings to the web. */
const GREY = '#f2f2f7';

describe('web redesign §1 — the green token pair', () => {
  it('keeps #00a38b as the brand and #007c6a as the text green', () => {
    expect(token('color-brand').toLowerCase()).toBe('#00a38b');
    expect(token('color-brand-text').toLowerCase()).toBe('#007c6a');
  });

  it('the text green reaches 4.5:1 as text on white and on grey, and under white text', () => {
    const text = token('color-brand-text');
    expect(ratio(text, WHITE)).toBeGreaterThanOrEqual(4.5); // 5.13, also white-on-green
    expect(ratio(text, GREY)).toBeGreaterThanOrEqual(4.5); // 4.60
  });

  it('the hover shade is deeper still, so hover never drops contrast', () => {
    const hover = token('color-brand-text-hover');
    expect(ratio(hover, WHITE)).toBeGreaterThan(ratio(token('color-brand-text'), WHITE));
    expect(ratio(hover, GREY)).toBeGreaterThanOrEqual(4.5);
  });

  it('the secondary grey reaches 4.5:1 on white and on grey', () => {
    const secondary = token('color-text-secondary');
    expect(ratio(secondary, WHITE)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(secondary, GREY)).toBeGreaterThanOrEqual(4.5);
  });

  it('the brand itself fails as text, which is why it is kept for marks', () => {
    const brand = token('color-brand');
    expect(ratio(brand, WHITE)).toBeLessThan(4.5); // 3.18
    expect(ratio(brand, GREY)).toBeLessThan(4.5); // 2.85
    // A dark label on a brand fill passes (the active unit segment uses one).
    expect(ratio('#1c2b33', brand)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('US-62 AC8 — a grade as text', () => {
  it('the amber and red grade colours reach 4.5:1 on white and on grey, and the rows use them', () => {
    for (const name of ['color-grade-warn-text', 'color-grade-bad-text']) {
      expect(ratio(token(name), WHITE), name).toBeGreaterThanOrEqual(4.5);
      expect(ratio(token(name), GREY), name).toBeGreaterThanOrEqual(4.5);
    }
    expect(css).toMatch(/\.md-status-warn \{ color: var\(--color-grade-warn-text\); \}/);
    expect(css).toMatch(/\.md-status-bad \{ color: var\(--color-grade-bad-text\); \}/);
  });
});

describe('web redesign §1 — each use is on the right token', () => {
  const rules = (sheet: string) => sheet.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map((r) => r.replace(/\s+/g, ' '));

  it.each([['styles.css', css], ['fields.css', fieldsCss], ['standalone.css', standaloneCss]])('%s never sets text in the brand green', (_, sheet) => {
    const textInBrand = rules(sheet).filter((r) => /(^|[;{ ])color:\s*(var\(--color-brand\)|#00a38b)/i.test(r));
    expect(textInBrand).toEqual([]);
  });

  // US-20 AC4a: the success green is a second green that fails as text, so text takes the text green.
  it.each([['styles.css', css], ['fields.css', fieldsCss], ['standalone.css', standaloneCss]])('US-20 AC4a: %s never sets text in the success green', (_, sheet) => {
    expect(ratio(token('color-success'), WHITE)).toBeLessThan(4.5); // 3.30
    const textInSuccess = rules(sheet).filter((r) => /(^|[;{ ])color:\s*(var\(\s*--color-success\s*[,)]|[^;]*#16a34a)/i.test(r));
    expect(textInSuccess).toEqual([]);
  });

  it('US-20 AC4a: the feedback thank-you and a normal stat status are in the text green', () => {
    expect(css).toMatch(/\.feedback-success \{\s*color: var\(--color-brand-text\);/);
    expect(css).toMatch(/\.stat-status\.status-normal \{\s*color: var\(--color-brand-text\);/);
  });

  // Opacity blends the text green into its background: 0.7 over white is about 3:1.
  // A parent's opacity fades its children too: `.a strong` under `.a { opacity: 0.6 }`
  // (the empty-plan lead was 2.4:1 that way). A sibling's opacity does not count.
  const fadedGreen = (sheet: string) => {
    const spaced = (sel: string) => sel.replace(/\s*>\s*/g, ' > ');
    const selectorsOf = (test: (body: string) => boolean) => new Set(rules(sheet)
      .map((r) => r.split('{'))
      .filter(([, body]) => body !== undefined && test(body))
      .flatMap(([sel]) => sel.split(',').map((x) => spaced(x.trim()))));
    const green = selectorsOf((b) => /(^|[; ])color:\s*var\(--color-brand-text/.test(b));
    const faded = selectorsOf((b) => /(^|[; ])opacity:\s*0?\.\d/.test(b));
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const underFadedParent = (sel: string) => [...faded].some((f) => new RegExp(`(^| )${esc(f)} (> )?[^+~ ]`).test(sel));
    return [...green].filter((sel) => faded.has(sel) || underFadedParent(sel));
  };

  it('counts a faded parent as fading its green children, and a faded sibling as not', () => {
    const green = 'color: var(--color-brand-text);';
    expect(fadedGreen(`.a { opacity: 0.6; } .a strong { ${green} } .a>em { ${green} } .a + b { ${green} } .ab i { ${green} }`))
      .toEqual(['.a strong', '.a > em']);
  });

  it.each([['styles.css', css], ['fields.css', fieldsCss], ['standalone.css', standaloneCss]])('%s never fades brand-green text with opacity', (_, sheet) => {
    expect(fadedGreen(sheet)).toEqual([]);
  });

  it.each([['styles.css', css], ['fields.css', fieldsCss], ['standalone.css', standaloneCss]])('%s never puts a white label on the brand green', (_, sheet) => {
    const whiteOnBrand = rules(sheet).filter((r) =>
      /background(-color)?:\s*(var\(--color-brand\)|#00a38b)/i.test(r) && /(^|[;{ ])color:\s*(#fff\b|#ffffff|white)/i.test(r));
    expect(whiteOnBrand).toEqual([]);
  });
});
