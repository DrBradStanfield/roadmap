import type { FileMedication, FileSupplement, HistoryChangeType } from './roadmap-file';
import { isEscalationKey } from './upsert-schemas';

// These drugName placeholders mean not taking. For PCSK9 inhibitors, 'yes' means taking.
const NON_TAKING_DRUG_NAMES = new Set(['none', 'no', 'not_yet', 'not_tolerated']);

export function isTakingDrug(drugName: string | null | undefined): boolean {
  return !!drugName && !NON_TAKING_DRUG_NAMES.has(drugName);
}

export function classifyMedicationChange(
  prev: Pick<FileMedication, 'drugName' | 'doseValue' | 'doseUnit'> | undefined,
  next: Pick<FileMedication, 'medicationKey' | 'drugName' | 'doseValue' | 'doseUnit'>,
): HistoryChangeType | null {
  // An escalation answer is not a medication.
  if (isEscalationKey(next.medicationKey)) return null;
  const wasTaking = prev !== undefined && isTakingDrug(prev.drugName);
  const nowTaking = isTakingDrug(next.drugName);
  if (!wasTaking && !nowTaking) return null;
  if (!wasTaking) return 'started';
  if (!nowTaking) return 'stopped';
  if (prev.drugName !== next.drugName) return 'switched';
  if (prev.doseValue !== next.doseValue || prev.doseUnit !== next.doseUnit) return 'dose_changed';
  return null;
}

export function classifySupplementChange(
  prev: Pick<FileSupplement, 'supplementName' | 'doseValue' | 'doseUnit' | 'status'> | undefined,
  next: Pick<FileSupplement, 'supplementName' | 'doseValue' | 'doseUnit' | 'status'>,
): HistoryChangeType | null {
  const wasActive = prev !== undefined && prev.status === 'active';
  const nowActive = next.status === 'active';
  if (!wasActive && !nowActive) return null;
  if (!wasActive) return 'started';
  if (!nowActive) return 'stopped';
  if (prev.supplementName !== next.supplementName) return 'switched';
  if (prev.doseValue !== next.doseValue || prev.doseUnit !== next.doseUnit) return 'dose_changed';
  return null;
}
