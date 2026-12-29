// US-02 AC4c: the one rule every box that saves a health value reads its text by. A number alone, or a number followed only
// by the box's own unit, is that number. Any other letters, another unit included, and any sign stay as they came.
import { describe, expect, it } from 'vitest';
import { LAB_CATALOG } from './lab-catalog';
import { isOwnUnit } from './own-unit';
import { parseLocalisedNumber } from './parseNumber';
import { numberText, pressureBoxText } from './typed-number';
import { UNIT_ALIASES } from './units-reported';
import { UNIT_DEFS } from './units';

const inBox = (test: string, unit: string) => (text: string) => numberText(text, (written) => isOwnUnit(test, unit, written));

describe('US-02 AC4c: numberText', () => {
  it.each<[test: string, unit: string, written: string[], other: string[]]>([
    ['ldl', 'mmol/L', ['mmol/L', 'MMOL/L', 'mmol / l', 'mmol/L ↑', 'mmol/L *'], ['mg/dL', '%', 'mmol/L H', 'mmol', 'g/L', '㎎/㎗', 'mmol/L 3', '"']],
    ['ldl', 'mg/dL', ['mg/dL', 'mg / dl'], ['mmol/L', 'mg/L']],
    ['psa', 'ng/mL', ['ng/mL', 'µg/L', 'μg/L', 'ug/L'], ['ng/dL', 'mmol/L']],
    ['creatinine', 'µmol/L', ['µmol/L', 'μmol/L', 'umol/L', 'micromol/L'], ['mmol/L', 'mg/dL']],
    ['lpa', 'mg/L', ['mg/L'], ['mg/dL', 'nmol/L']],
    ['hba1c', '%', ['%'], ['mmol/mol', '％ H']],
    ['weight', 'lbs', ['lb', 'lbs', 'pounds', 'lbs.', '#'], ['kg', 'kgs', 'st']],
    ['weight', 'kg', ['kg', 'kgs', 'kg.', 'kilos', 'Kilograms'], ['lbs', '#', 'g']],
    ['waist', 'in', ['in', 'in.', 'inches', '"', '″', '”'], ['cm', "'", 'ft']],
    ['waist', 'cm', ['cm', 'cms', 'cm.', 'centimetre', 'centimeter', 'centimetres', 'centimeters'], ['in', '"', "'"]],
    ['systolic_bp', 'mmHg', ['mmHg', 'mm Hg'], ['kPa']],
    ['ferritin', 'µg/L', ['µg/L', 'ug/L', 'mcg/L', 'ng/mL', 'ng / mL'], ['mg/L', 'pmol/L']],
    ['egfr', 'mL/min/1.73m²', ['mL/min/1.73m²', 'mL/min/1.73 m2', 'ml/min/1.73 m²'], ['mL/s']],
    ['platelets', '×10⁹/L', ['×10⁹/L', 'x10^9/L', '10*3/uL'.replace('10', 'x10')], ['/µL', '×10¹²/L']],
    ['d_dimer', 'mg/L FEU', ['mg/L FEU', 'mg/l (FEU)', 'µg/mL FEU'], ['mg/L', 'ng/mL FEU']],
    ['my own test', 'Zorg/L', ['zorg/L'], ['mg/L']],
  ])('%s in %s: %j are its own unit, %j are not', (test, unit, written, other) => {
    const read = inBox(test, unit);
    for (const u of written) for (const text of [`5.2 ${u}`, `5.2${u}`, ` 5.2\u00a0${u} `]) expect([text, read(text)]).toEqual([text, '5.2']);
    for (const u of other) expect(read(`5.2 ${u}`), u).toBe(`5.2 ${u}`);
  });

  it('every spelling the unit table and the lab catalogue give a box\'s own unit is read; one on another scale is not', () => {
    for (const [metric, spellings] of Object.entries(UNIT_ALIASES)) for (const [spelling, alias] of Object.entries(spellings)) {
      const { si, conventional } = UNIT_DEFS[metric as keyof typeof UNIT_DEFS].label;
      const own = alias.scale === undefined && (alias.system === 'si' || si === conventional);
      expect([metric, spelling, inBox(metric, si)(`5.2 ${spelling}`)]).toEqual([metric, spelling, own ? '5.2' : `5.2 ${spelling}`]);
    }
    for (const e of LAB_CATALOG) {
      for (const u of [e.unit, ...(e.unitAliases ?? [])]) expect([e.key, u, inBox(e.key, e.unit)(`5.2 ${u}`)]).toEqual([e.key, u, '5.2']);
      for (const u of Object.keys(e.conversions ?? {})) expect([e.key, u, inBox(e.key, e.unit)(`5.2 ${u}`)]).toEqual([e.key, u, `5.2 ${u}`]);
    }
  });

  it.each(['less than 0.1', '0.1 or less', 'below 5', 'LDL 5.2', 'LDL 5.2 mmol/L', '<5 mmol/L', '-5', '+5', '~5', '5.2 H', '5e1', '1 234', '4.1 - 5.2', '2026-09-01', '1\n2',
    '5.2 mmol/L (3.9 mmol/L)', '5Ⅴ', '5 ½', '10³', '5.2 mmol/L¹', '™5', 'none', '/'])('%j stays as it came', (text) => {
    expect(inBox('ldl', 'mmol/L')(text)).toBe(text);
  });

  it.each([['5.2', '5.2'], [' 5,2 ', '5,2'], ['5.2 ↑', '5.2'], ['(5.2)', '5.2'], ['5.2*', '5.2'], ['"5.2"', '5.2'], ['1,234 mmol/L', '1,234'], ['5.2\nmmol/L', '5.2'], ['   ', '']])('%j gives %j', (text, number) => {
    expect(inBox('ldl', 'mmol/L')(text)).toBe(number);
  });

  it('never gives a number other than the only one in the text', () => {
    const before = ['', ' ', 'less than ', 'LDL ', '<', '(', '3 ', '-', '~', '½ ', '٣ '], after = ['', ' ', ' mmol/L', 'mg/dL', ' H', ' or less', ' ↑', ')', '-6', ' 7', '²', ' %', '\n8', 'e1', ' mmol/L 9'];
    const numbers = ['5', '5.2', '5,2', '1,234', '0.05', '120', '5.'];
    for (const b of before) for (const n of numbers) for (const a of after) {
      const text = b + n + a, read = inBox('ldl', 'mmol/L')(text);
      if (read !== text) expect([text, parseLocalisedNumber(read), text.match(/[\p{N}.,]+/gu)]).toEqual([text, parseLocalisedNumber(n), [n]]);
      if (/\p{L}/u.test(text) && a !== ' mmol/L') expect(read).toBe(text);
      const held = pressureBoxText('', text.replace('mmol/L', 'kPa'));
      if (/^\d+$/.test(held)) expect([text, held]).toEqual([text, n.replace(/\.$/, '')]);
    }
  });

  it('answers at once on a long paste', () => {
    const start = Date.now();
    for (const text of [`5 a${' '.repeat(1e5)}b`, `5${' '.repeat(1e5)}`, '5 '.repeat(5e4), 'a'.repeat(1e5)]) inBox('ldl', 'mmol/L')(text);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
