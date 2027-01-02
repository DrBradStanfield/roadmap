import { ageOnDay, birthInBounds } from './calc-basic';
import { comparatorOf, limitRepresentative } from './lab-limits';
import { PSA_LINES } from './units';

export const PSA_BIENNIAL_BELOW = 2.5;
export type Birth = { birthYear?: number | undefined; birthMonth?: number | undefined };
type Reading = { value: number; comparator?: unknown; raisedBefore?: boolean };
export type DatedPsa = Reading & { recordedAt?: string | null | undefined };
export type PsaBand =
  | { kind: 'below-interval' | 'interval' | 'raised'; line: number }
  | { kind: 'undecided'; line: number; raisedBefore: boolean };

export function psaBand(row: Reading, age: number): PsaBand {
  const line = age < PSA_LINES.splitAge ? PSA_LINES.under70 : PSA_LINES.from70;
  const { comparator } = comparatorOf(row);
  if (comparator && limitRepresentative('psa', comparator, row.value, line) === null)
    return { kind: 'undecided', line, raisedBefore: row.raisedBefore === true };
  const raised = comparator ? comparator.startsWith('>') : row.value >= line;
  const low = row.value < PSA_BIENNIAL_BELOW || (comparator === '<' && row.value === PSA_BIENNIAL_BELOW);
  return { kind: raised ? 'raised' : low ? 'below-interval' : 'interval', line };
}

export function datedPsa(row: DatedPsa, savedBirth: Birth, now?: Date): PsaBand | undefined {
  const birth = birthInBounds(savedBirth, now);
  if (!birth.birthYear || !row.recordedAt) return;
  const born = `${birth.birthYear}-${String(birth.birthMonth ?? 1).padStart(2, '0')}`;
  if (row.recordedAt.slice(0, 7) < born) return;
  return psaBand(row, ageOnDay(birth.birthYear, birth.birthMonth, row.recordedAt));
}
