import { UNIT_OVERRIDES_KEY } from './browser-keys';
import { needsLpaCheck } from '@roadmap/health-core/lpa-check';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { isLpaUnit, recordLpaUnit } from '@roadmap/health-core/cell-unit';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { LpaUnit, UnitSystem } from '@roadmap/health-core/units';
import { getLpaUnit, getShownErase, setLpaUnit } from './roadmap-data';
import { trackProductEvent } from './server-api';
import { chosenRecord, DRAFTS_CLEARED_EVENT, getJson, LPA_CHECK_KEPT_KEY, pageOnChosenRecord, safeGetItem, setJson } from './storage';
import { answerId } from './stamped-storage';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';

// A hand edit can leave anything in saved. The legacy 'conventional' toggle meant mg/L.
export function effectiveLpaUnit(saved: unknown, legacy: unknown, unitSystem: UnitSystem): LpaUnit {
  if (!isLpaUnit(saved) && legacy === 'conventional') return 'mg/L';
  if (!isLpaUnit(saved) && legacy === 'si') return 'nmol/L';
  return recordLpaUnit(saved, unitSystem);
}

function legacyToggle(): unknown {
  try {
    return JSON.parse(safeGetItem(UNIT_OVERRIDES_KEY) ?? '{}')?.lpa;
  } catch {
    return undefined;
  }
}

const listeners = new Set<() => void>();
function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener(REMOTE_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener(REMOTE_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

function chooseLpaUnit(unit: LpaUnit, from: LpaUnit): void {
  if (unit !== from) trackProductEvent('lpa_unit_selected', { unit, from }); // the labels, never a value
  setLpaUnit(unit, getShownErase()); // Use the erase shown at the choice.
  for (const onChange of listeners) onChange();
}

export function useLpaUnit(unitSystem: UnitSystem): [LpaUnit, (unit: LpaUnit) => void] {
  const saved = useSyncExternalStore(subscribe, getLpaUnit);
  // HealthTool clears the old toggles when the unit system changes, and only then.
  const legacy = useMemo(legacyToggle, [unitSystem]);
  const unit = effectiveLpaUnit(saved, legacy, unitSystem);
  return [unit, useCallback((next: LpaUnit) => chooseLpaUnit(next, unit), [unit])];
}

const OLD_NMOL_PER_MG_L = 0.24;

// If the browser refuses storage, keep answers here so Move never waits on a hidden question.
const keptHere = new Set<string>();

// Read ungated: only the record holding those rows carries their ids, and transfers carry answers.
const stored = (): unknown[] => {
  const kept = getJson<unknown>(LPA_CHECK_KEPT_KEY);
  return Array.isArray(kept) ? kept : [];
};
const keptIds = (): unknown[] => [...stored().map(answerId), ...keptHere];

// typed is the number entered in the mg/L field, rounded to two places.
export interface LpaCheck { row: ApiMeasurement; typed: number }

// An explicit 'conventional' choice meant real mg/L.
// A user who switched to SI may have typed into the default mg/L field first.
export function lpaRowsToCheck(rows: ApiMeasurement[], unitSystem: UnitSystem): LpaCheck[] {
  if (unitSystem !== 'conventional' || legacyToggle() === 'conventional') return [];
  const kept = keptIds();
  return rows
    .filter(r => r.metricType === 'lpa' && needsLpaCheck(r) && !kept.includes(r.id))
    .map(row => ({ row, typed: Number((row.value / OLD_NMOL_PER_MG_L).toFixed(2)) }));
}

export function keepLpaAsIs(id: string): void {
  // Kept ids are off-file health data cleared at log-off.
  // Only a page on the chosen record may write them.
  if (pageOnChosenRecord()) {
    // Store the record and erase shown so an erase clears only earlier answers.
    setJson(LPA_CHECK_KEPT_KEY, [...stored(), ...[...keptHere, id].map((kept) => ({ id: kept, erase: getShownErase(), record: chosenRecord() }))]);
  }
  if (!stored().map(answerId).includes(id)) keptHere.add(id);
  else if (pageOnChosenRecord()) keptHere.clear();
  for (const onChange of listeners) onChange();
}

// An erase or log-off must clear pending answers so they can never be written later.
if (typeof window !== 'undefined') {
  window.addEventListener(DRAFTS_CLEARED_EVENT, () => {
    keptHere.clear();
    for (const onChange of listeners) onChange();
  });
}

// The move panel and the check itself must see an answer as soon as it is given, in this tab or another.
export function useLpaKept(): string {
  return useSyncExternalStore(subscribe, () => `${keptHere.size}:${safeGetItem(LPA_CHECK_KEPT_KEY)}`);
}
