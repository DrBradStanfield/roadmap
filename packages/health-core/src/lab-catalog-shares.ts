// A share is a test of its own. Never work it out from a count or store it as one.
import type { LabCatalogEntry } from './lab-catalog';
import type { ValidationRange } from './units';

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
