// @vitest-environment jsdom
/**
 * US-62 AC58 (design review 2026-12-13): phone styles jsdom cannot compute, resolved from styles.css
 * (testing/css-cascade.ts) on synthetic elements, with the store themes' rules loaded AFTER ours, the worst
 * case, so each check holds wherever a theme's sheet lands. The theme rules are the two stores' own, read live
 * in WebKit (values made concrete); the picture itself is checked by tools/webkit-phone-probes.mjs after a deploy.
 */
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cascaded, compare, focusOn, nest, parseRules, specificity, withImports } from '../testing/css-cascade';

const PHONE = 390;
afterEach(() => { document.body.replaceChildren(); });

const THEME = `
  h1, h2, h3, h4, h5, .h0, .h1, .h2, .h3, .h4, .h5 { font-family: Montserrat, sans-serif; letter-spacing: 0.6px; }
  :focus { outline: 2px solid currentcolor; outline-offset: 2px; }
  :focus-visible { outline: 2px solid currentcolor; box-shadow: 0 0 0 3px #fff, 0 0 5px 4px rgba(18, 18, 18, .3); }
  input, textarea, select { font-size: inherit; line-height: inherit; font-family: inherit; }
  textarea, input:not([type="checkbox"], [type="radio"]) { background-color: #fff; border-color: #000; }
`;
const SOURCE = withImports(resolve(__dirname, '../styles.css')); // fields.css inlined, as the build does
const RULES = parseRules(SOURCE + THEME);
const at = (el: Element, property: string, states: string[] = []) =>
  cascaded(el, property, { width: PHONE, states: [[el, states]] }, RULES);
/** Every declaration block whose selector list names `selector`. */
const blocks = (selector: RegExp) => [...SOURCE.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, sel]) => selector.test(sel)).map(([, , body]) => body);

describe('US-62 AC58: the theme\'s rules stay off the tool, and small controls are 44px targets', () => {
  it('"Your plan is ready." keeps the tool\'s font and draws no focus box when the page focuses it', () => {
    const title = nest('health-tool', 'h3|mh-ready-title');
    expect(at(title, 'font-family')).toBe('var(--font-family-base)');
    expect(at(title, 'letter-spacing')).toBe('normal');
    for (const states of [[':focus'], [':focus', ':focus-visible']]) {
      expect(at(title, 'box-shadow', states)).toBe('none');
      expect(at(title, 'outline', states)).toBe('none');
      expect(at(title, 'border', states)).toBe('0');
      expect(at(title, 'background', states)).toBe('none');
    }
  });

  it('a tab draws no ring on a tap, and a keyboard\'s ring in the text green inside its own rounded edge (kept where :focus-visible is unknown)', () => {
    const tab = nest('health-tool', 'hr-tabbar', 'button|hr-tab');
    expect(at(tab, 'outline', [':focus'])).toBe('none');
    expect(at(tab, 'box-shadow', [':focus'])).toBe('none');
    expect(at(tab, 'outline', [':focus', ':focus-visible'])).toBe('2px solid var(--color-brand-text)');
    expect(at(tab, 'outline-offset', [':focus', ':focus-visible'])).toBe('-4px');
    // A browser without :focus-visible drops the rule that names it, and the plain :focus ring stays.
    expect(blocks(/:not\(:focus-visible\)/).join('')).not.toMatch(/box-shadow|outline-offset/);
    expect(blocks(/\.hr-tab:focus\s*$/).join('')).toMatch(/outline: 2px solid var\(--color-brand-text\);\s*outline-offset: -4px/);
    expect(at(tab, 'border-radius')).toBe('10px');
  });

  it('the supplement dose and unit: 16px text, 44px tall, the tool\'s own border, not the theme\'s', () => {
    const row = nest('health-tool', 'supplement-row');
    const dose = row.appendChild(Object.assign(document.createElement('input'), { className: 'supplement-dose' }));
    const unit = row.appendChild(Object.assign(document.createElement('select'), { className: 'supplement-unit' }));
    for (const el of [dose, unit]) {
      expect(at(el, 'font-size')).toBe('var(--control-font-size)');
      expect(at(el, 'min-height')).toBe('44px');
      expect(at(el, 'border')).toBe('var(--control-border)');
    }
    expect(SOURCE).toMatch(/--control-font-size:\s*16px/);
    // The theme sets only the border's colour, which the helper does not set against our shorthand: ours outranks it.
    for (const ours of ['.health-tool .supplement-dose', '.health-tool .supplement-unit']) {
      expect(compare(specificity(ours), specificity('input:not([type="checkbox"], [type="radio"])'))).toBeGreaterThan(0);
    }
    expect(at(unit, 'width')).toBe('96px'); // "capsules" at 16px beside the chevron
  });

  it('Account\'s storage button keeps 10px above and below its words', () => {
    const btn = nest('health-tool', 'mh-account', 'mh-settings', 'hr-sync', 'button|hr-sync-btn hr-sync-btn-full');
    expect(at(btn, 'padding-top')).toBe('10px');
    expect(at(btn, 'padding-bottom')).toBe('10px');
  });

  it('the reminder email\'s placeholder is the tool\'s secondary text colour', () => {
    const placeholder = blocks(/\.email-capture-row input\[type="email"\]::placeholder/).join('');
    expect(placeholder).toMatch(/color:\s*var\(--color-text-secondary\)/);
    expect(placeholder).toMatch(/opacity:\s*1/);
  });

  it('the unit pills take a centred 44px press on a phone', () => {
    const areas = blocks(/\.unit-toggle-pill::after/);
    expect(areas).toHaveLength(1);
    for (const body of areas) {
      expect(body).toMatch(/position:\s*absolute/);
      expect(body).toMatch(/top:\s*calc\(50% - 22px\)/);
      expect(body).toMatch(/bottom:\s*calc\(50% - 22px\)/);
      expect(body).toMatch(/left:\s*min\(-?\d+px, calc\(50% - 22px\)\)/);
      expect(body).toMatch(/right:\s*min\(-?\d+px, calc\(50% - 22px\)\)/);
    }
    expect(at(nest('health-tool', 'a|source-code-link'), 'position')).toBe('relative');
  });

  it('"View source code" reaches 10px up, short of Send and Cancel 12px above it, and 44px down', () => {
    const own = blocks(/\.health-tool \.source-code-link::after\s*$/).join('');
    expect(own).toMatch(/top:\s*-10px/);
    expect(own).toMatch(/bottom:\s*min\(0px, calc\(100% - 34px\)\)/); // 10px + its height + (34px - its height) = 44px
    expect(blocks(/\.feedback-actions\s*$/).join('')).toMatch(/margin-bottom:\s*12px/);
  });
});

describe('US-62 AC59: text controls stay at 16px on a phone, including on focus', () => {
  const standalone = withImports(resolve(__dirname, '../../standalone/standalone.css'));
  const rules = parseRules(SOURCE + standalone + THEME).filter(r => /font(-size)?\s*:/.test(r.body));
  const chat = parseRules(withImports(resolve(__dirname, '../chat-styles.css')) + THEME);
  const controlSize = cascaded(document.documentElement, '--control-font-size', PHONE);
  const cases = [
    ['health-tool', 'supplement-add mh-add-test', 'input|', 'text', '16px'],
    ['health-tool', 'supplement-add', 'input|', 'text', '13px'],
    ['health-tool', 'alr-add-form', 'select|alr-add-select', '', '13px'],
    ...['name', 'value', 'unit', 'date'].map(key =>
      ['health-tool', 'alr-add-form', 'input|alr-add-input alr-add-' + key, key === 'date' ? 'date' : 'text', '13px']),
    ['health-tool', 'email-capture-row', 'input|', 'email', '15px'],
    ['health-tool', 'feedback-form', 'input|feedback-input', 'email', '14px'],
    ['health-tool', 'feedback-form', 'textarea|feedback-textarea', '', '14px'],
    ['health-tool', 'chat-key-gate-form', 'input|', 'password', '13px'],
    ['health-tool', 'chat-input-shell', 'textarea|chat-input', '', '14px'],
    ['health-tool', 'bt-cell-draft-date', 'input|bt-date-hidden-icon', 'date', 'inherit'],
    ['health-tool', 'bt-cell-movable', 'input|bt-date-hidden-icon', 'date', 'inherit'],
    ['upload-modal', 'upload-list-picker', 'input|bt-date-hidden-icon', 'date', 'inherit'],
    ['health-tool', 'hr-sync-form', 'input|', 'email', '13px'],
    ['hr-modal', 'hr-sync-form', 'input|', '', '13px'],
    ['hr-modal', 'hr-sync-form', 'input|', 'password', '13px'],
    ...['text', 'number', 'email', 'search', 'date', 'tel'].map(type => ['health-tool', '', 'input|', type, 'inherit']),
    ['health-tool', '', 'select|', '', 'inherit'],
    ['health-tool', '', 'textarea|', '', 'inherit'],
  ];
  it.each(cases)('%s / %s / %s %s', (root, parent, control, type, desktop) => {
    const el = nest(root, parent, control);
    if (type) el.setAttribute('type', type);
    for (const states of [[], focusOn(el)]) {
      for (const width of [PHONE, 768]) {
        const size = cascaded(el, 'font-size', { width, states }, rules);
        expect(size === 'var(--control-font-size)' ? controlSize : size).toBe('16px');
      }
      expect(cascaded(el, 'font-size', { width: 769, states }, rules)).toBe(desktop);
    }
  });

  // The shared rule wins on specificity alone: moved before every other rule, each control still gets it.
  const shared = (r: (typeof rules)[number]) => r.selectors.some(s => s.startsWith('.health-tool input:not('));
  const sharedFirst = [...rules.filter(shared), ...rules.filter(r => !shared(r))];
  it.each(cases)('order does not decide: %s / %s / %s %s', (root, parent, control, type) => {
    const el = nest(root, parent, control);
    if (type) el.setAttribute('type', type);
    for (const states of [[], focusOn(el)]) {
      const size = cascaded(el, 'font-size', { width: PHONE, states }, sharedFirst);
      expect(size === 'var(--control-font-size)' ? controlSize : size).toBe('16px');
    }
  });

  it('up to 400px the email box and its button each take a full line, whatever the button says', () => {
    const row = nest('health-tool', 'email-capture', 'email-capture-row');
    const input = row.appendChild(Object.assign(document.createElement('input'), { type: 'email' }));
    for (const width of [320, 360, 375, 390, 400]) {
      expect(cascaded(row, 'flex-direction', width, RULES)).toBe('column');
      expect(cascaded(input, 'flex', width, RULES)).toBe('none');
    }
    expect(cascaded(row, 'flex-direction', 401, RULES)).toBeUndefined();
    expect(cascaded(input, 'flex', 401, RULES)).toBe('1');
    expect(cascaded(row, 'flex-wrap', 320, RULES)).toBeUndefined(); // no wrap that a shorter label could undo
  });

  it('the store\'s own controls outside the tool keep the theme\'s size', () => {
    for (const [root, control] of [['search-modal', 'input|search__input'], ['newsletter-form', 'input|field__input'], ['modal', 'textarea|'], ['', 'select|']]) {
      const el = nest(root, control);
      for (const sheet of [rules, chat]) expect(cascaded(el, 'font-size', { width: PHONE, states: focusOn(el) }, sheet)).toBe('inherit');
    }
  });

  it('the separate chat sheet also covers the focused composer and key field', () => {
    for (const root of ['chat-section', 'chat-embed']) {
      const key = nest(root, 'chat-key-gate-form', 'input|');
      key.setAttribute('type', 'password');
      for (const el of [key, nest(root, 'chat-input-shell', 'textarea|chat-input')]) {
        expect(cascaded(el, 'font-size', PHONE, chat)).toBe('16px');
        expect(cascaded(el, 'font-size', { width: PHONE, states: focusOn(el) }, chat)).toBe('16px');
      }
    }
  });
});

describe('US-62 AC70: store headings and focus', () => {
  it.each(['upload-modal', 'hr-modal'])('%s keeps its own dialog title', modal => {
    const title = nest(modal, modal === 'hr-modal' ? 'h2|' : 'h3|');
    title.setAttribute('tabindex', '-1');
    expect(at(title, 'font-family')).toBe('var(--font-family-base)');
    expect(at(title, 'letter-spacing')).toBe('normal');
    expect(at(title, 'box-shadow', [':focus', ':focus-visible'])).toBe('none');
  });

  it.each(['mh-settings-head', 'hr-library', 'section|', 'inbox-consent'])('sheet headings in %s', parent => {
    for (const [tag, size, weight] of [['h3', '22px', '700'], ['h4', '17px', '600']]) {
      const heading = nest('health-tool', 'dialog|mh-sheet', parent, tag + '|');
      expect(at(heading, 'font-size')).toBe(size);
      expect(at(heading, 'font-weight')).toBe(weight);
      expect(at(heading, 'letter-spacing')).toBe('normal');
    }
  });

  it('keeps one ring on supplement search and the pill and unit labels together', () => {
    const input = nest('health-tool', 'supplement-add', 'input|');
    expect(at(input, 'box-shadow', [':focus', ':focus-visible'])).toBe('none');
    expect(at(input, 'outline', [':focus'])).toBe('2px solid var(--color-brand-text)');
    expect(at(nest('health-tool', 'h4|mh-group-label'), 'display')).toBe('flex');
    expect(at(nest('bt-cell-name', 'bt-unit-segments'), 'flex-wrap')).toBe('nowrap');
    expect(at(nest('bt-unit-segments', 'button|bt-unit-segment'), 'white-space')).toBe('nowrap');
  });
});
