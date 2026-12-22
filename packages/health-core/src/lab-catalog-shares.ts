// A share is a test of its own. Never work it out from a count or store it as one.
import { canonicalLabValue, resolveLabCatalogEntry, type LabCatalogEntry } from './lab-catalog';
import type { ValidationRange } from './units';

// The files import each other. Keep functions used at load time hoisted.
// Do not read the catalogue until a row is filed.
export function shareEntries(): LabCatalogEntry[] {
  return [
    { key: 'neutrophils_pct', label: 'Neutrophils (%)', group: 'haematology', unit: '%', aliases: ['neutrophils %', 'neutrophil %', 'neut %', 'neutrophils percent'], shareOf: 'neutrophils' },
    { key: 'lymphocytes_pct', label: 'Lymphocytes (%)', group: 'haematology', unit: '%', aliases: ['lymphocytes %', 'lymphocyte %', 'lymphs %', 'lymphocytes percent'], shareOf: 'lymphocytes' },
    { key: 'monocytes_pct', label: 'Monocytes (%)', group: 'haematology', unit: '%', aliases: ['monocytes %', 'monocyte %', 'monocytes percent'], shareOf: 'monocytes' },
    { key: 'eosinophils_pct', label: 'Eosinophils (%)', group: 'haematology', unit: '%', aliases: ['eosinophils %', 'eosinophil %', 'eos %', 'eosinophils percent'], shareOf: 'eosinophils' },
    { key: 'basophils_pct', label: 'Basophils (%)', group: 'haematology', unit: '%', aliases: ['basophils %', 'basophil %', 'baso %', 'basophils percent'], shareOf: 'basophils' },
    { key: 'immature_granulocytes_pct', label: 'Immature granulocytes (%)', group: 'haematology', unit: '%', aliases: ['immature granulocytes %', 'immature grans %'], shareOf: 'immature_granulocytes' },
    { key: 'reticulocytes_pct', label: 'Reticulocytes (%)', group: 'haematology', unit: '%', aliases: ['reticulocytes %', 'reticulocyte %', 'retic %'], shareOf: 'reticulocytes' },
    // NRBC per 100 white cells is the same number as NRBC in % of the white count.
    { key: 'nrbc_per_100_wbc', label: 'NRBC (per 100 WBC)', group: 'haematology', unit: '/100 WBC', aliases: ['nrbc per 100 wbc', 'nrbc %', 'nrbc/100 wbc'], unitAliases: ['%'], shareOf: 'nrbc' },
  ];
}

// NRBC are excluded from the white count, so NRBC per 100 WBC can exceed 100.
// The ceiling of 1000 guards against typing mistakes.
export function shareRanges(): Record<string, ValidationRange> {
  const ranges: Record<string, ValidationRange> = Object.fromEntries(shareEntries().map((e) => [e.key, { min: 0, max: 100 }]));
  return { ...ranges, nrbc_per_100_wbc: { min: 0, max: 1000 } };
}

const SHARE_OF_COUNT: ReadonlyMap<string, LabCatalogEntry> = new Map(shareEntries().map((e) => [e.shareOf!, e]));

// Keep the printed name's own factor (BUN) unless the unit identifies a share.
// File the count and its share in separate slots.
export function labNameForUnit(name: string, unit: string): string {
  const share = SHARE_OF_COUNT.get(resolveLabCatalogEntry(name)?.key ?? '');
  return share && canonicalLabValue(share, 0, unit) !== null ? share.key : name;
}
