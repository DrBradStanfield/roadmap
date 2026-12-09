// US-77: the record's reasons that say less than the full plan's drop one named paragraph each, with the tags and
// references only that paragraph cited. This pins the source: a change to the full plan's paragraph count or to the
// dropped words fails here, so the record never drops the wrong paragraph silently.
import { describe, expect, it } from 'vitest';
import { BP_MEASURE_EVIDENCE, SCOPE_AND_LIFESTYLE_EVIDENCE } from './evidence-general';
import { RECORD_DROPPED_PARAGRAPHS, RECORD_SHORTER_REASONS } from './suggestions-lifestyle-always';

const SOURCES = { 'low-salt': SCOPE_AND_LIFESTYLE_EVIDENCE['low-salt'], 'measure-bp': BP_MEASURE_EVIDENCE['measure-bp'] };
const DROPPED_OPENS = {
  'low-salt': 'A potassium-enriched salt substitute (75% sodium chloride, 25% potassium chloride) lowered stroke',
  'measure-bp': 'This plan aims for <120/80 mmHg, as some doctors do, based on the SPRINT and ESPRIT trials',
};

describe('the record\'s shorter reasons drop one pinned paragraph each (US-77)', () => {
  it('covers exactly the two cards', () => {
    expect(Object.keys(RECORD_DROPPED_PARAGRAPHS).sort()).toEqual(['low-salt', 'measure-bp']);
    expect(Object.keys(RECORD_SHORTER_REASONS).sort()).toEqual(['low-salt', 'measure-bp']);
  });

  for (const id of ['low-salt', 'measure-bp'] as const) {
    it(`${id}: the source has two paragraphs, the second is the one named, and the reason keeps the first`, () => {
      const paragraphs = SOURCES[id].reason.split('\n\n');
      expect(paragraphs).toHaveLength(2);
      const drop = RECORD_DROPPED_PARAGRAPHS[id];
      expect(paragraphs[drop.paragraph].startsWith(DROPPED_OPENS[id])).toBe(true);
      expect(RECORD_SHORTER_REASONS[id].reason).toBe(paragraphs[0]);
    });

    it(`${id}: every tag and reference it names was in the source and is gone; the rest stay in order`, () => {
      const drop = RECORD_DROPPED_PARAGRAPHS[id];
      const source = SOURCES[id];
      for (const g of drop.guidelines) expect(source.guidelines).toContain(g);
      for (const r of drop.references) expect(source.references.filter((s) => s.label.startsWith(r))).toHaveLength(1);
      const shorter = RECORD_SHORTER_REASONS[id];
      expect(shorter.guidelines).toEqual(source.guidelines.filter((g) => !drop.guidelines.includes(g)));
      expect(shorter.references).toEqual(source.references.filter((s) => !drop.references.some((r) => s.label.startsWith(r))));
      expect(shorter.references.length).toBe(source.references.length - drop.references.length);
    });
  }

  it('the tags and references dropped are the ones only the dropped paragraph cited', () => {
    expect(RECORD_SHORTER_REASONS['measure-bp'].guidelines).toEqual(['ACC/AHA 2017']);
    expect(RECORD_SHORTER_REASONS['low-salt'].references.some((r) => /SSaSS|NG136|Gulati 2025/.test(r.label))).toBe(false);
    expect(RECORD_SHORTER_REASONS['measure-bp'].references.some((r) => /SPRINT|ESPRIT/.test(r.label))).toBe(false);
  });
});
