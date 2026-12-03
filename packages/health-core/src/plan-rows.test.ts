// US-62 AC49: the rows built from the plan, the cases the plan records do not reach
// (widget-src's plan-rows-characterisation snapshots pin the rest as the web draws them).
import { describe, expect, it } from 'vitest';
import { planRows, tileGrade } from './plan-rows';
import type { StatTile } from './stat-tiles';

const tile = (key: StatTile['key'], value: string, status?: StatTile['status']): StatTile =>
  ({ key, label: key === 'egfr' ? 'eGFR' : key.toUpperCase(), value, unit: key === 'egfr' ? 'mL/min/1.73m²' : '', about: '', ...(status && { status }) });
const none = { tiles: [], series: { egfr: [], whtr: [] }, egfrCurrent: null, labEgfrHeld: false, totalCholesterolDay: null };

describe('plan rows (US-62 AC49)', () => {
  it.each([
    ['urgent', 'bad'], ['attention', 'warn'], ['normal', null], ['info', null], [undefined, null],
  ] as const)('a tile toned %s grades its row %s', (tone, grade) => {
    expect(tileGrade(tile('egfr', '25', { label: 'x', ...(tone && { tone }) }))).toBe(grade);
  });
  it('no tile, no grade', () => expect(tileGrade(undefined)).toBeNull());

  it('a lab eGFR the record no longer holds as a series opens creatinine\'s page', () => {
    const egfr = (labEgfrHeld: boolean) => planRows({
      ...none, tiles: [tile('egfr', '28', { label: 'Severely Decreased', tone: 'urgent' })], labEgfrHeld,
      series: { egfr: [{ id: 'a', day: '2026-10-01', value: 28, source: 'lab' }], whtr: [] }, egfrCurrent: { day: '2026-10-01', source: 'lab' },
    }).egfr;
    expect(egfr(true)).toMatchObject({ subject: { kind: 'lab', seriesKey: 'egfr' }, target: 'Severely Decreased · Lab result', status: 'bad', previous: null, trend: [28] });
    expect(egfr(false)?.subject).toEqual({ kind: 'core', metric: 'creatinine' });
  });

  it('the eGFR trend is the plan\'s point and the six before it, oldest first', () => {
    const days = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, day: `2026-0${9 - i}-01`, value: 60 + i, source: 'calculated' as const }));
    const row = planRows({ ...none, tiles: [tile('egfr', '60')], egfrCurrent: { day: '2026-09-01', source: 'calculated' }, series: { egfr: days, whtr: [] } }).egfr!;
    expect(row.trend).toEqual([66, 65, 64, 63, 62, 61, 60]);
    expect(row.previous).toBe('61');
    expect(row.target).toBe('Calculated');
    expect(row.status).toBeNull();
  });

  it('nothing from a plan with no tiles and no series', () => {
    expect(planRows(none)).toEqual({ whtr: null, nonHdl: null, egfr: null, weightTarget: null });
  });
});
