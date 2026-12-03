/**
 * Recorded medication changes on a value chart (US-06 AC4; the iPhone's metric
 * pages, US-25 AC9b): which changes mark which metric's chart, and the words
 * each one carries. One source for the web's HistoryPanel and the iPhone
 * engine's `historyJson`, so an over-the-air engine can change the phone's.
 */
import type { FileMedication } from './roadmap-file';
import { isTakingDrug } from './history-change';
import { isEscalationKey } from './upsert-schemas';
import { stampInstant } from './merge';
import { compareRecordedAt } from './measurement-history';

/** The chart metrics each medication affects. */
const MED_CHART_MAP: Record<string, string[]> = {
  statin: ['ldl', 'apob', 'total_cholesterol'],
  ezetimibe: ['ldl', 'apob', 'total_cholesterol'],
  bempedoic_acid: ['ldl', 'apob', 'total_cholesterol'],
  pcsk9i: ['ldl', 'apob', 'total_cholesterol'],
  glp1: ['hba1c', 'weight', 'triglycerides'],
  sglt2i: ['hba1c', 'weight'],
  metformin: ['hba1c'],
};

/** Each medication key's name, as the iPhone chat's banner and a PCSK9 inhibitor's chart pin print it. */
export const MEDICATION_NAMES: Record<string, string> = {
  statin: 'Statin', ezetimibe: 'Ezetimibe', statin_escalation: 'Statin higher dose or switch', pcsk9i: 'PCSK9 inhibitor',
  bempedoic_acid: 'Bempedoic acid', glp1: 'GLP-1 medication', glp1_escalation: 'GLP-1 higher dose or switch',
  sglt2i: 'SGLT2 inhibitor', metformin: 'Metformin',
};

/** One recorded medication change, as the history view reads it. */
export interface MedicationChange {
  id: string;
  medicationKey: string;
  drugName: string;
  doseValue: number | null;
  doseUnit: string | null;
  changeType: string;
  /** When the change was recorded, not a claimed treatment date. */
  recordedAt: string;
}

/** A file's `medicationHistory` as the history view reads it, oldest first: rows without a
 *  change type, a drug name or a real time are kept in the file but not shown. */
export function medicationChanges(rows: FileMedication[]): MedicationChange[] {
  // An escalation row an earlier build wrote is an answer, not a medication
  // change (US-06 AC11): the file keeps it, the history view does not show it.
  return rows
    .filter(h => Object.prototype.hasOwnProperty.call(ACTIONS, h.changeType ?? '')
      && typeof h.medicationKey === 'string' && !isEscalationKey(h.medicationKey) && typeof h.drugName === 'string'
      && Number.isFinite(recordedTime(h.updatedAt)))
    .map(h => ({
      id: h.id, medicationKey: h.medicationKey, drugName: h.drugName,
      doseValue: h.doseValue, doseUnit: h.doseUnit,
      changeType: h.changeType!, recordedAt: h.updatedAt,
    }))
    .sort((a, b) => compareRecordedAt(a.recordedAt, b.recordedAt) || a.id.localeCompare(b.id));
}

export interface ChartAnnotation {
  id: string;
  /** Epoch ms: `recordedTime` of the change. */
  date: number;
  label: string;
}

const ACTIONS: Record<string, string> = {
  started: 'Recorded start:',
  stopped: 'Recorded stop:',
  dose_changed: 'Recorded dose change:',
  switched: 'Recorded switch to:',
};

/** A recorded time on a chart's axis, the same on the web and the iPhone (the web's value
 *  points use it too, as `chartTimestamp`): a day slot (a date, or
 *  exactly midnight UTC) sits at the reader's local midnight, as the web's charts plot it; any other
 *  stamp is its instant, read by `stampInstant` so V8 and JavaScriptCore agree. */
export function recordedTime(recordedAt: string): number {
  const instant = stampInstant(recordedAt);
  const day = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt]00:00:00(?:\.0+)?[Zz])?$/.exec(recordedAt);
  // A day the calendar lacks is no time, in either branch (re-check N1).
  if (!day || !Number.isFinite(instant)) return instant;
  return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime();
}

/** Project recorded events only; never infer a treatment timeline from merged order. */
export function medicationAnnotations(history: MedicationChange[]): Record<string, ChartAnnotation[]> {
  const map: Record<string, ChartAnnotation[]> = {};
  for (const h of history) {
    const metrics = MED_CHART_MAP[h.medicationKey];
    const action = ACTIONS[h.changeType];
    const date = recordedTime(h.recordedAt);
    if (!Array.isArray(metrics) || typeof action !== 'string' || !Number.isFinite(date)) continue;
    // Stops saved as 'none' do not retain the old drug. Name the category
    // instead of guessing which merged row preceded it. A name that is not a
    // string (a hand-edited file) is unknown, so it names the category too.
    const name = typeof h.drugName !== 'string' || !isTakingDrug(h.drugName) || h.drugName === 'yes' ? h.medicationKey : h.drugName;
    // A PCSK9 inhibitor recorded as 'yes' or by its key reads as the category's name (US-06 AC24).
    const displayName = name === 'pcsk9i' ? MEDICATION_NAMES.pcsk9i : name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');
    // The old form row ('pcsk9i', 140 mg) holds a default dose nobody entered, so it shows none; any other dose shows (US-06 AC24).
    const legacyFormDose = h.medicationKey === 'pcsk9i' && h.drugName === 'pcsk9i' && h.doseValue === 140 && h.doseUnit === 'mg';
    const hasDose = !legacyFormDose && Number.isFinite(h.doseValue) && (h.doseValue as number) > 0 && typeof h.doseUnit === 'string' && h.doseUnit !== '';
    const dose = h.changeType !== 'stopped' && hasDose ? ` ${h.doseValue}${h.doseUnit}` : '';
    const ann = { id: h.id, date, label: `${action} ${displayName}${dose}` };
    for (const metric of metrics) (map[metric] ??= []).push(ann);
  }
  return map;
}
