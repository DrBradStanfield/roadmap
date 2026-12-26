// US-07 AC15a: the low-HDL card and get_plan print an HDL below its line on that side of it. Synthetic values.
import { describe, expect, it } from 'vitest';
import { buildChatContextJson } from './chat-context';
import { computePlan, planPayload } from './plan';
import { createEmptyFile, createMeasurement } from './roadmap-file';
import { formatDisplayValue } from './units-display';
import { toCanonicalValue, type UnitSystem } from './units';

const NOW = new Date('2026-10-31T12:00:00.000Z');
const mg = (value: number) => toCanonicalValue('hdl', value, 'conventional');
// Written out so a changed threshold fails here.
const LINE = { male: 40 / 38.67, female: 50 / 38.67 } as const;
type Sex = keyof typeof LINE;

function plan(hdl: number, sex: Sex | undefined, unitSystem: UnitSystem) {
  const file = createEmptyFile({ deviceId: 'hdl_line', now: NOW.toISOString() });
  Object.assign(file.profile, { sex, heightCm: 175, birthYear: 1975, birthMonth: 1, unitSystem });
  const at = '2026-10-01T00:00:00.000Z';
  file.measurements = [createMeasurement({ id: 'm0', metricType: 'hdl', value: hdl, recordedAt: at, createdAt: at })];
  const payload = planPayload(computePlan(file, NOW));
  const text = payload.suggestions.find((s) => s.id === 'hdl-low')?.description;
  return { text, listed: payload.currentValues.find((v) => v.metric === 'hdl')?.value };
}

describe('US-07 AC15a: a low HDL prints below its line', () => {
  it.each<[string, number, Sex, UnitSystem, string]>([
    ['woman, 1.28 mmol/L', 1.28, 'female', 'si', '1.28 mmol/L is below optimal (1.29 mmol/L for women)'],
    ['woman, 1.25 mmol/L', 1.25, 'female', 'si', '1.25 mmol/L is below optimal (1.29 mmol/L for women)'],
    ['woman, 49 mg/dL shown in mmol/L', mg(49), 'female', 'si', '1.26 mmol/L is below optimal (1.29 mmol/L for women)'],
    ['woman, 1.29 mmol/L shown in mg/dL', 1.29, 'female', 'conventional', '49.8 mg/dL is below optimal (50 mg/dL for women)'],
    ['man, 1.03 mmol/L shown in mg/dL', 1.03, 'male', 'conventional', '39.8 mg/dL is below optimal (40 mg/dL for men)'],
    // Away from the line, and in a man's mmol/L, the number is rounded as before.
    ['woman, 1.2 mmol/L', 1.2, 'female', 'si', '1.2 mmol/L is below optimal (1.29 mmol/L for women)'],
    ['man, 1.03 mmol/L', 1.03, 'male', 'si', '1.0 mmol/L is below optimal (1.03 mmol/L for men)'],
    ['man, 39 mg/dL', mg(39), 'male', 'conventional', '39 mg/dL is below optimal (40 mg/dL for men)'],
    // Her line is 1.2930: beside a value that prints as 1.29 it shows one more digit (Brad, 2026-12-25).
    ['woman, 1.29 mmol/L', 1.29, 'female', 'si', '1.29 mmol/L is below optimal (1.293 mmol/L for women)'],
    ['woman, 1.2929 mmol/L', 1.2929, 'female', 'si', '1.29 mmol/L is below optimal (1.293 mmol/L for women)'],
    ['woman, 1.285 mmol/L', 1.285, 'female', 'si', '1.28 mmol/L is below optimal (1.29 mmol/L for women)'],
  ])('%s', (_name, hdl, sex, unit, words) => {
    const { text, listed } = plan(hdl, sex, unit);
    expect(text).toBe(`Your HDL of ${words}. Exercise and healthy fats can help raise HDL.`);
    expect(listed).toBe(words.split(' ')[0]);
    // The self-host chat and the run_roadmap tool send the card's own text.
    const chat = JSON.parse(buildChatContextJson({ sex, heightCm: 175, birthYear: 1975, birthMonth: 1, hdlC: hdl, unitSystem: unit })!);
    expect(chat.currentSuggestions.find((c: { id: string }) => c.id === 'hdl-low').description).toBe(text);
  });

  it('values around both lines: the card shows for the same values, and prints a number below the line', () => {
    for (const sex of ['male', 'female'] as const) for (const unit of ['si', 'conventional'] as const) {
      const values = [...Array.from({ length: 61 }, (_, i) => (90 + i) / 100), ...Array.from({ length: 41 }, (_, i) => mg(30 + i)), LINE[sex], LINE[sex] - 1e-9, 1.285, 1.2929, 1.293];
      for (const hdl of values) {
        const { text, listed } = plan(hdl, sex, unit);
        const name = `${sex} ${unit} ${hdl}`;
        expect(text !== undefined, name).toBe(hdl < LINE[sex]);
        if (!text) { expect(listed, name).toBe(formatDisplayValue('hdl', hdl, unit)); continue; }
        const [, value, line] = /Your HDL of ([\d.]+) \S+ is below optimal \(([\d.]+) /.exec(text)!;
        expect(listed, name).toBe(value);
        expect(Number(value), name).toBeLessThan(Number(line));
        expect(line, name).toBe(unit === 'conventional' ? (sex === 'male' ? '40' : '50') : sex === 'male' ? '1.03' : value === '1.29' ? '1.293' : '1.29');
      }
    }
  });

  it('no sex on record: no card, and the value rounds as before', () => {
    expect(plan(1.28, undefined, 'si')).toEqual({ text: undefined, listed: '1.3' });
  });
});
