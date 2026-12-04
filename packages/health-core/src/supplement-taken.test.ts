// US-06 AC29: a typed name that names a supplement already taken adds nothing, so neither client offers Add.
import { describe, expect, it } from 'vitest';
import { customSupplementMatch, supplementTaken, takenSupplementNames } from './input-form';

const row = (supplementKey: string, supplementName: string, status: string) => ({ supplementKey, supplementName, status });
const rows = [
  row('custom_taurine', ' Taurine ', 'active'),
  row('creatine', 'Creatine', 'active'),
  row('custom_glycine', 'Glycine', 'stopped'),
];

describe('supplementTaken and takenSupplementNames (US-06 AC29)', () => {
  it('lists each active supplement\'s name, trimmed, and no stopped one', () => {
    expect(takenSupplementNames(rows)).toEqual(['Taurine', 'Creatine']);
  });

  it('is true for a listed name in any case and spacing, as the match reads it, and false otherwise', () => {
    for (const name of takenSupplementNames(rows)) {
      expect(supplementTaken(name, rows), name).toBe(true);
      expect(supplementTaken(`  ${name.toUpperCase()} `, rows), name).toBe(true);
      expect(customSupplementMatch(name, rows)?.status).toBe('active');
    }
    expect(supplementTaken('Glycine', rows)).toBe(false);
    expect(supplementTaken('Magnesium', rows)).toBe(false);
  });
});
