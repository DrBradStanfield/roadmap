import { expect, it } from 'vitest';
import { calculateHealthResults } from './calculations';
import * as evidence from './evidence';
import { isSourceLink } from './library/source-link';
import { RECORD_SCREENING_ROWS } from './record-screening';
import { ENDOMETRIAL_BLEEDING_EVIDENCE } from './screening-bleeding';
import { RECORD_ALCOHOL_EVIDENCE, RECORD_SHORTER_REASONS, RECORD_SLEEP_FITNESS_EVIDENCE } from './suggestions-lifestyle-always';
import * as products from './us-product-cards';

const addresses = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(addresses);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, held]) =>
    typeof held === 'string' ? (/^(link|url|\w+Url)$/.test(key) ? [held] : []) : addresses(held));
};

const plan = (units: 'si' | 'conventional') => calculateHealthResults(
  { sex: 'female', heightCm: 160, weightKg: 92, birthYear: 1970, birthMonth: 1, ldlC: 4.9, systolicBp: 152, diastolicBp: 94 },
  units, undefined, undefined, undefined, new Date('2026-12-31T12:00:00Z')).suggestions;

it.each([
  { name: 'the evidence', held: { ...evidence, tiles: [evidence.getIbwEvidence('female'), evidence.getBmiEvidence(27, 'female')] }, least: 100 },
  { name: 'the record cards\' evidence', held: [RECORD_ALCOHOL_EVIDENCE, RECORD_SHORTER_REASONS, RECORD_SLEEP_FITNESS_EVIDENCE, ENDOMETRIAL_BLEEDING_EVIDENCE], least: 5 },
  { name: 'the record\'s screening rows', held: RECORD_SCREENING_ROWS, least: 5 },
  { name: 'the product cards', held: { ...products }, least: 5 },
  { name: 'a plan in SI units', held: plan('si'), least: 20 },
  { name: 'a plan in US units', held: plan('conventional'), least: 20 },
])('US-73 AC21a every address in $name is https', ({ held, least }) => {
  const found = addresses(held);
  expect(found.length).toBeGreaterThan(least);
  expect(found.filter(address => !isSourceLink(address))).toEqual([]);
});

it.each(['si', 'conventional'] as const)('US-73 AC21a the %s plan holds both product links', units => {
  expect(plan(units).filter(card => card.link).map(card => card.id)).toEqual(['skin-moisturizer', 'skin-sunscreen']);
});
