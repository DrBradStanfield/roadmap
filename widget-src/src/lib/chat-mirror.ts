import type { HealthInputs } from '@roadmap/health-core/types';
import { screeningsToInputs, type ApiMeasurement, type ApiMedication, type ApiScreening } from '@roadmap/health-core/mappings';
import { labEgfrOf } from '@roadmap/health-core/plan';
import { withCholesterolPair } from '@roadmap/health-core/lipid-readings';
import { planPsa } from '@roadmap/health-core/measurement-history';
import type { ApiLabValue } from './api-types';
import { getEraseIdentity, loadAllHistorySync, loadLabValuesSync, loadLatestMeasurementsSync } from './roadmap-data';
import { tabMirror, saveToLocalStorage } from './storage';

export interface MirrorSources {
  profile: Partial<HealthInputs>;
  /** Newest saved row per metric. */
  latest: ApiMeasurement[];
  medications: ApiMedication[];
  screenings: ApiScreening[];
  labRows: readonly ApiLabValue[];
  /** Every saved measurement is needed to check whether PSA was raised before. */
  history: readonly ApiMeasurement[];
}

// A new visitor or a record erased on another device.
export const NO_RECORD: MirrorSources = { profile: {}, latest: [], medications: [], screenings: [], labRows: [], history: [] };

// Derive lab eGFR and PSA here so neither falls behind its saved sources.
export function mirrorOf(saved: MirrorSources, now: Date) {
  return {
    inputs: saved.profile,
    previousMeasurements: withCholesterolPair(saved.latest, saved.history),
    medications: saved.medications,
    screenings: saved.screenings,
    labEgfr: labEgfrOf(saved.labRows),
    psa: planPsa(saved.history, now, screeningsToInputs(saved.screenings)) ?? null,
  };
}

/** The only mirror writer. Never throws, so the save still settles. */
export function writeMirror(saved: Partial<MirrorSources>, savedUnder?: string): void {
  try {
    const erase = getEraseIdentity();
    if (!erase || (savedUnder !== undefined && erase !== savedUnder)) return;
    // Omitted profile and lists use this tab's saved values, excluding held changes.
    // Omitted measurements and labs come from the store and are empty before it opens.
    const cached = tabMirror(erase);
    const record = saved.latest ? null : loadLatestMeasurementsSync();
    const m = mirrorOf({
      profile: saved.profile ?? cached?.inputs ?? {},
      medications: saved.medications ?? cached?.medications ?? [],
      screenings: saved.screenings ?? cached?.screenings ?? [],
      latest: saved.latest ?? record?.previousMeasurements ?? [],
      labRows: saved.labRows ?? loadLabValuesSync() ?? [],
      history: saved.history ?? record?.history ?? loadAllHistorySync(),
    }, new Date());
    saveToLocalStorage(erase, m);
  } catch (error) {
    console.warn('Failed to write the chat mirror:', error);
  }
}
