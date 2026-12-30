import { expect, it, vi } from 'vitest';
import { REMINDER_CATEGORIES } from './reminders';
import { cmpStr } from './record-time';
import { LAB_CATALOG } from './lab-catalog';
import { monthYearOfDay, shortDay } from './chart-days';
import { compareLabels, groupedNumber } from './english';

it.each(['en-GB', 'en-NZ', 'en-US'])('US-25: %s dates match every month in Node', locale => {
  for (const [i, name] of 'Jan Feb Mar Apr May Jun Jul Aug Sept Oct Nov Dec'.split(' ').entries()) {
    const day = `2026-${String(i + 1).padStart(2, '0')}-03`;
    const month = locale === 'en-US' && i === 8 ? 'Sep' : name;
    const short = locale === 'en-US' ? `${month} 3, 2026` : `3 ${month} 2026`;
    const options = { timeZone: 'UTC', month: 'short', year: 'numeric' } as const;
    expect(new Date(day).toLocaleDateString(locale, { ...options, day: 'numeric' })).toBe(short);
    expect(new Date(day).toLocaleDateString(locale, options)).toBe(`${month} 2026`);
    vi.stubGlobal('Intl', undefined);
    try {
      expect(shortDay(day, locale)).toBe(short);
      expect(monthYearOfDay(day, locale)).toBe(`${month} 2026`);
    } finally { vi.unstubAllGlobals(); }
  }
});

it('US-25: English grouping rounds the shortest decimal like Node', () => {
  for (const n of [0, -0, 999, 1000, -1234567.89, 0.000012345678901234567, 1e-7, 1e-20, 5e-21, -1e-22,
    9.999999999999999e-7, 1e21, -1.23456e30, Number.MAX_VALUE, Number.MIN_VALUE, Infinity, -Infinity, NaN]) {
    expect(groupedNumber(n)).toBe(n.toLocaleString('en-US', { maximumFractionDigits: 20 }));
  }
});

it.each([false, true])('US-25: catalogue and reported names without Intl, numeric %s', numeric => {
  const labels = [...LAB_CATALOG.map(t => t.label), 'Éclair', 'eclair', 'Eclair', 'éclair', 'éclair', 'ÉCLAIR',
    'Ångström', 'Angstrom', 'Á', 'À', 'Ä', 'å', 'a2', 'a02', 'B-20', 'B-3', 'A 2', 'A 10', 'A 02', 'A-1', 'A_1', 'A.1', 'A/1', 'A (1)', 'B12', 'B2', 'a', 'A'];
  const expected = [...labels].sort(new Intl.Collator('en', { numeric }).compare);
  vi.stubGlobal('Intl', undefined);
  try { expect(labels.sort((a, b) => compareLabels(a, b, numeric))).toEqual(expected); }
  finally { vi.unstubAllGlobals(); }
});

it('US-25: every pair of reminder categories keeps its tie order', () => {
  for (const a of REMINDER_CATEGORIES) for (const b of REMINDER_CATEGORIES) {
    expect(cmpStr(a, b)).toBe(Math.sign(a.localeCompare(b)));
  }
});
