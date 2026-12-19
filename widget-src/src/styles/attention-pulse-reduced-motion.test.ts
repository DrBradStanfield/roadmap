// @vitest-environment jsdom
/**
 * US-01 AC2a: the next-expected field's attention glow holds still under
 * `prefers-reduced-motion: reduce`, at the brightest point of its pulse, as the
 * storage button's glow does (standalone.css, US-09 AC19). Without that
 * preference it pulses as before.
 *
 * css-cascade.ts reads every media query as a screen with no motion preference,
 * so this file hands it the same rules with the preference flipped to reduce.
 * Each tree uses the class names and input types its component renders, so a
 * reset on a real class (the starting table's `.bt-input.bt-input`) counts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { STYLES, cascaded, focusOn, nest, parseRules, withImports, type Rule } from '../testing/css-cascade';

const REDUCE = '(prefers-reduced-motion: reduce)';
const NO_PREFERENCE = '(prefers-reduced-motion: no-preference)';
/** The rules as a browser with reduced motion asked for reads them. */
const reduced = (rules: Rule[]): Rule[] => rules.map((r) => (r.media?.includes('prefers-reduced-motion')
  ? { ...r, media: r.media.split(REDUCE).join('(min-width: 0px)').split(NO_PREFERENCE).join('(max-width: -1px)') }
  : r));
const STANDALONE = parseRules(withImports(resolve(__dirname, '../../standalone/standalone.css')));
const PULSE = 'attention-pulse 2s ease-in-out infinite';
/** The storage button's still glow under reduced motion, read from standalone.css. */
const still = (width: number) => cascaded(nest('hr-sync', 'button|hr-sync-btn hr-sync-btn-attention'), 'box-shadow', width, reduced(STANDALONE));

afterEach(() => { document.body.innerHTML = ''; });

/** `nest`, with an input type on the innermost element. */
const typed = (type: string, ...classLists: string[]): HTMLElement => {
  const el = nest(...classLists);
  el.setAttribute('type', type);
  return el;
};

/** Each control the app wraps in `.field-attention`, with the classes its component renders. */
const CELL = ['health-tool', 'bt-cell-value bt-cell-input bt-cell-draft field-attention', 'span|bt-cell-input-row'];
const FIELDS: Array<[string, () => HTMLElement]> = [
  ['the sex toggle (AboutYou)', () => nest('health-tool', 'health-field field-attention', 'sex-toggle')],
  ['the birth month select (AboutYou)', () => nest('health-tool', 'health-field-group', 'health-field field-attention', 'select|')],
  ['the birth year input (AboutYou)', () => typed('number', 'health-tool', 'health-field-group', 'health-field stage-reveal field-attention', 'input|')],
  ['the height cm input (HeightField)', () => typed('number', 'health-tool', 'health-field field-attention', 'input|')],
  ['the height feet input (HeightField)', () => typed('text', 'health-tool', 'health-field field-attention', 'height-fieldset', 'input|')],
  ['the weight input (LongitudinalField)', () => typed('number', 'health-tool', 'health-field field-attention', 'longitudinal-input-row', 'input|')],
  ['the weight cell (StartingInfoVitals)', () => nest(...CELL, 'input|bt-input')],
  ['the weight cell, active (StartingInfoVitals)', () => nest(...CELL, 'input|bt-input bt-input-active')],
  ['the weight cell, with an error (StartingInfoVitals)', () => nest(...CELL, 'input|bt-input bt-input-error')],
  ['the email box (PlanPdf)', () => typed('email', 'health-tool', 'email-capture no-print field-attention', 'email-capture-row', 'input|')],
  ['the email box, with an error (PlanPdf)', () => typed('email', 'health-tool', 'email-capture no-print field-attention', 'email-capture-row', 'input|error')],
];

describe('US-01 AC2a: the attention glow holds still under reduced motion', () => {
  it('reads the storage button\'s still glow from standalone.css (the precedent)', () => {
    const button = nest('hr-sync', 'button|hr-sync-btn hr-sync-btn-attention');
    expect(cascaded(button, 'animation', 1024, reduced(STANDALONE))).toBe('none');
    expect(still(1024)).toBe('0 0 6px 3px rgba(0, 163, 139, 0.38)');
  });

  for (const width of [393, 1024]) {
    it.each(FIELDS)(`%s at ${width}px: no animation, the button's still glow`, (_, make) => {
      const el = make();
      expect(cascaded(el, 'animation', width, reduced(STYLES))).toBe('none');
      expect(cascaded(el, '-webkit-animation', width, reduced(STYLES))).toBe('none');
      expect(cascaded(el, 'box-shadow', width, reduced(STYLES))).toBe(still(width));
    });

    it.each(FIELDS)(`%s at ${width}px with no preference: still pulses (control)`, (_, make) => {
      const el = make();
      expect(cascaded(el, 'animation', width)).toBe(PULSE);
      expect(cascaded(el, '-webkit-animation', width)).toBe(PULSE);
    });
  }

  describe('focused, under reduced motion: the control\'s own focus rule decides', () => {
    const focused = (el: HTMLElement) => cascaded(el, 'box-shadow', { width: 1024, states: focusOn(el) }, reduced(STYLES));
    const health = FIELDS.filter(([name]) => /AboutYou|HeightField|LongitudinalField/.test(name) && !name.includes('sex'));
    it.each(health)('%s shows the field focus ring (fields.css), not the glow', (_, make) => {
      expect(focused(make())).toBe('0 0 0 3px rgba(0, 163, 139, 0.1)');
    });
    it.each(FIELDS.filter(([name]) => name.includes('PlanPdf')))('%s shows the email focus ring (report-capture.css), not the glow', (_, make) => {
      expect(focused(make())).toBe('0 0 0 2px rgba(37, 99, 235, 0.1)');
    });
    it.each(FIELDS.filter(([name]) => name.includes('StartingInfoVitals')))('%s keeps the still glow', (_, make) => {
      expect(focused(make())).toBe(still(1024));
    });
  });

  it('a field that is not the next one neither pulses nor glows, with or without the preference (control)', () => {
    const el = typed('number', 'health-tool', 'health-field', 'input|');
    for (const rules of [STYLES, reduced(STYLES)]) {
      expect(cascaded(el, 'animation', 1024, rules)).toBeUndefined();
      expect(cascaded(el, 'box-shadow', 1024, rules)).toBeUndefined();
    }
  });
});
