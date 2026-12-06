// US-62 AC47: the save path's slot rule (`activeRowIndex`) is the display's
// (`dayReadings`): one active row per (metric, day). US-07 AC30: a slot holding
// two active rows keeps the one merge keeps (`rowIsNewer`: later createdAt, then
// the larger id), whatever the array order; the outputs below moved with it.
import { describe, expect, it } from 'vitest';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { dayReadings } from '@roadmap/health-core/day-readings';
import { activeRowIndex } from './matrix-save';

function row(id: string, metricType: string, recordedAt: string, extra: Partial<ApiMeasurement> = {}): ApiMeasurement {
  return { id, metricType, value: 1, recordedAt, createdAt: recordedAt, status: 'active', correctsId: null, ...extra };
}

const twoOnOneDay = [
  row('w-am', 'weight', '2024-03-01T09:00:00.000Z'),
  row('w-pm', 'weight', '2024-03-01T18:00:00.000Z'),
];
const chain = [
  row('w0', 'weight', '2024-03-02T09:00:00.000Z', { status: 'entered-in-error' }),
  row('w1', 'weight', '2024-03-02T09:00:00.000Z', { status: 'entered-in-error', correctsId: 'w0' }),
  row('w2', 'weight', '2024-03-02T09:00:00.000Z', { correctsId: 'w1' }),
];
const records: Record<string, ApiMeasurement[]> = {
  'two active on one day': twoOnOneDay,
  'two active on one day, reversed': [...twoOnOneDay].reverse(),
  'a correction chain': chain,
  'a correction chain, reversed': [...chain].reverse(),
  'every row entered in error': [row('x', 'weight', '2024-03-03', { status: 'entered-in-error' })],
  'null and missing status': [
    row('n1', 'ldl', '2024-03-04T09:00:00Z', { status: null as unknown as undefined }),
    { ...row('u1', 'hdl', '2024-03-04T09:00:00Z'), status: undefined },
    row('u2', 'hdl', '2024-03-04T10:00:00Z'),
  ],
  'limit values': [
    row('l1', 'crp', '2024-03-05T09:00:00Z', { comparator: '<' }),
    row('l2', 'crp', '2024-03-05T10:00:00Z'),
    row('l3', 'crp', '2024-03-06T10:00:00Z', { comparator: '>' }),
  ],
  'malformed or short recordedAt': [
    row('s1', 'weight', '2024'),
    row('s2', 'weight', '2024-03-07'),
    row('s3', 'weight', '2024-03-07T23:30:00-05:00'),
    row('s4', 'waist', ''),
    row('s5', 'waist', 'not a date at all'),
  ],
  'several metrics on one day': [
    row('m1', 'weight', '2024-03-08T09:00:00Z'),
    row('m2', 'systolic_bp', '2024-03-08T09:00:00Z'),
    row('m3', 'diastolic_bp', '2024-03-08T09:00:00Z'),
    row('m4', 'ldl', '2024-03-08T09:00:00Z'),
    row('m5', 'systolic_bp', '2024-03-08T12:00:00Z'),
    row('m6', 'weight', '2024-03-08T07:00:00Z', { status: 'entered-in-error' }),
  ],
};

const slots = (rows: ApiMeasurement[]) => [...activeRowIndex(rows)].map(([slot, r]) => `${slot} -> ${r.id}`);

describe('activeRowIndex holds the display rule (US-62 AC47)', () => {
  it('picks the row merge would keep in each slot (US-07 AC30)', () => {
    expect(Object.fromEntries(Object.entries(records).map(([name, rows]) => [name, slots(rows)]))).toMatchInlineSnapshot(`
      {
        "a correction chain": [
          "2024-03-02|weight -> w2",
        ],
        "a correction chain, reversed": [
          "2024-03-02|weight -> w2",
        ],
        "every row entered in error": [],
        "limit values": [
          "2024-03-05|crp -> l2",
          "2024-03-06|crp -> l3",
        ],
        "malformed or short recordedAt": [
          "2024|weight -> s1",
          "2024-03-07|weight -> s3",
          "|waist -> s4",
          "not a date|waist -> s5",
        ],
        "null and missing status": [
          "2024-03-04|ldl -> n1",
          "2024-03-04|hdl -> u2",
        ],
        "several metrics on one day": [
          "2024-03-08|weight -> m1",
          "2024-03-08|systolic_bp -> m5",
          "2024-03-08|diastolic_bp -> m3",
          "2024-03-08|ldl -> m4",
        ],
        "two active on one day": [
          "2024-03-01|weight -> w-pm",
        ],
        "two active on one day, reversed": [
          "2024-03-01|weight -> w-pm",
        ],
      }
    `);
  });

  it('agrees with dayReadings on every record', () => {
    for (const rows of Object.values(records)) {
      const shown = [...dayReadings(rows)].flatMap(([metric, days]) => days.map((d) => `${d.day}|${metric} -> ${d.id}`));
      expect([...shown].sort()).toEqual([...slots(rows)].sort());
    }
  });

  it('throws on a row with no recordedAt, as dayReadings does', () => {
    const broken = [{ ...row('b1', 'weight', ''), recordedAt: undefined as unknown as string }];
    expect(() => activeRowIndex(broken)).toThrow(TypeError);
    expect(() => dayReadings(broken)).toThrow(TypeError);
  });
});
