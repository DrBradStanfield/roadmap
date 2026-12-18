// @vitest-environment jsdom
/**
 * US-01 AC2a: the next-expected field's attention glow holds still under
 * `prefers-reduced-motion: reduce`, at the brightest point of its pulse, as the
 * storage button's glow does (standalone.css, US-09 AC19). Without that
 * preference it pulses as before.
 *
 * css-cascade.ts reads every media query as a screen with no motion preference,
 * so this file hands it the same rules with the preference flipped to reduce.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { STYLES, cascaded, nest, parseRules, withImports, type Rule } from '../testing/css-cascade';

const REDUCE = '(prefers-reduced-motion: reduce)';
const NO_PREFERENCE = '(prefers-reduced-motion: no-preference)';
/** The rules as a browser with reduced motion asked for reads them. */
const reduced = (rules: Rule[]): Rule[] => rules.map((r) => (r.media?.includes('prefers-reduced-motion')
  ? { ...r, media: r.media.split(REDUCE).join('(min-width: 0px)').split(NO_PREFERENCE).join('(max-width: -1px)') }
  : r));
const STANDALONE = parseRules(withImports(resolve(__dirname, '../../standalone/standalone.css')));
const PULSE = 'attention-pulse 2s ease-in-out infinite';

afterEach(() => { document.body.innerHTML = ''; });

/** Each place the app puts `.field-attention` round a control (AboutYou, LongitudinalField, StartingInfoVitals, the email box). */
const FIELDS: Array<[string, () => HTMLElement]> = [
  ['the sex toggle in About you', () => nest('health-tool', 'health-field field-attention', 'sex-toggle')],
  ['a select in About you (birth month)', () => nest('health-tool', 'health-field field-attention', 'select|')],
  ['an input in a longitudinal field (height)', () => nest('health-tool', 'health-field field-attention', 'input|')],
  ['the weight cell in the starting table', () => nest('health-tool', 'bt-cell-input bt-cell-draft field-attention', 'input|')],
  ['the email box', () => nest('health-tool', 'email-capture field-attention', 'input|')],
];

describe('US-01 AC2a: the attention glow holds still under reduced motion', () => {
  it('reads the storage button\'s still glow from standalone.css (the precedent)', () => {
    const button = nest('hr-sync', 'button|hr-sync-btn hr-sync-btn-attention');
    expect(cascaded(button, 'animation', 1024, reduced(STANDALONE))).toBe('none');
    expect(cascaded(button, 'box-shadow', 1024, reduced(STANDALONE))).toBe('0 0 6px 3px rgba(0, 163, 139, 0.38)');
  });

  for (const width of [393, 1024]) {
    it.each(FIELDS)(`%s at ${width}px: no animation, the button's still glow`, (_, make) => {
      const el = make();
      const glow = cascaded(nest('hr-sync', 'button|hr-sync-btn hr-sync-btn-attention'), 'box-shadow', width, reduced(STANDALONE));
      expect(cascaded(el, 'animation', width, reduced(STYLES))).toBe('none');
      expect(cascaded(el, '-webkit-animation', width, reduced(STYLES))).toBe('none');
      expect(cascaded(el, 'box-shadow', width, reduced(STYLES))).toBe(glow);
    });

    it.each(FIELDS)(`%s at ${width}px with no preference: still pulses (control)`, (_, make) => {
      const el = make();
      expect(cascaded(el, 'animation', width)).toBe(PULSE);
      expect(cascaded(el, '-webkit-animation', width)).toBe(PULSE);
      expect(cascaded(el, 'box-shadow', width)).toBeUndefined();
    });
  }

  it('a field that is not the next one neither pulses nor glows, with or without the preference (control)', () => {
    const el = nest('health-tool', 'health-field', 'input|');
    for (const rules of [STYLES, reduced(STYLES)]) {
      expect(cascaded(el, 'animation', 1024, rules)).toBeUndefined();
      expect(cascaded(el, 'box-shadow', 1024, rules)).toBeUndefined();
    }
  });
});
