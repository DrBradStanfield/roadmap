// The chat context a client sends (US-15 AC11): chatContextOf and the row
// sanitizers it shares with buildChatContextJson. Moved verbatim out of
// chat-context.ts, which re-exports chatContextOf, so a client can build the
// payload without the plan engine the server's builder runs.
import type { ChatContextPayload } from './chat-context';
import type { CreatinineDay, HealthInputs } from './types';
import type { UnitSystem } from './units';
import { SCREENING_KEYS } from './upsert-schemas';
import { savedDoseMg } from './chat-edit-dose';
import { screeningRange, screeningsToInputs, type ApiMedication, type ApiScreening } from './mappings';
import { buildMeasurementHistory, newestExactPoint, HISTORY_CAP_PER_METRIC, type MeasurementHistoryMap } from './measurement-history';
import type { Comparator } from './lab-limits';

/**
 * The context every widget-side chat sends: the inputs the plan reads, the
 * unit system, the medications and screenings on record, and the dated
 * history built from `dated` (any rows with a `recordedAt`; the old PSA answers count in its `raisedBefore`, US-06 AC21 item 6).
 */
export function chatContextOf(
  inputs: Partial<HealthInputs> & CreatinineDay,
  unitSystem: UnitSystem,
  medications: ApiMedication[],
  screenings: ApiScreening[],
  dated: Array<{ metricType: string; value: number; recordedAt?: string | null; comparator?: Comparator; id?: string; createdAt?: string; raisedBefore?: boolean }>,
): ChatContextPayload {
  const screeningRowsSent = screenings.flatMap(r => (r && typeof r === 'object' ? [{ screeningKey: r.screeningKey, value: r.value }] : []));
  const measurementHistory = withCreatinineDraft(buildMeasurementHistory(dated, HISTORY_CAP_PER_METRIC, new Date(), screeningsToInputs(screeningRows(screeningRowsSent))), inputs);
  // A limit travels as `limits` alone (US-12 AC20): its field's representative
  // stays home, so a client allow-list that strips `limits` (an older phone)
  // cannot pass it off as an exact value. The builder grades `limits` again.
  const sent: Record<string, unknown> = { ...inputs };
  for (const field of Object.keys(inputs.limits ?? {})) delete sent[field];
  // The creatinine's day stays home too (US-07 AC7): the server reads it from
  // measurementHistory (withCreatinineDraft put it there), so a phone's
  // allow-list never has to know the key.
  delete sent.creatinineDay;
  return {
    ...(sent as Partial<HealthInputs>),
    unitSystem,
    // The mirror is localStorage, so a row may be anything: skip what is not
    // an object, and the builder drops the rest. The dose goes in mg (US-67 AC9).
    medications: medications.flatMap(m => (m && typeof m === 'object'
      ? [{ medicationKey: m.medicationKey, drugName: m.drugName, doseValue: savedDoseMg(m) }] : [])),
    screenings: screeningRowsSent,
    ...(Object.keys(measurementHistory).length > 0 ? { measurementHistory } : {}),
  };
}

/**
 * US-07 AC7: the plan may read an unsaved draft dated its own day
 * (`creatinineDay`). When it is not the newest saved point, it travels as one
 * more creatinine point marked `draft`, after the saved ones, which it never
 * displaces; the server reads its day and drops it (historyOf). A typed value
 * carries the client's day (withLabEgfr sets it), so the server never guesses it.
 */
function withCreatinineDraft(history: MeasurementHistoryMap, inputs: Partial<HealthInputs> & CreatinineDay): MeasurementHistoryMap {
  const { creatinine, creatinineDay } = inputs;
  if (creatinine === undefined || !creatinineDay || inputs.limits?.creatinine) return history;
  const series = history.creatinine ?? [];
  const newest = newestExactPoint(series);
  if (newest?.value === creatinine && newest.date === creatinineDay) return history;
  return { ...history, creatinine: [...series, { date: creatinineDay, value: creatinine, draft: true }] };
}

// ---------------------------------------------------------------------------
// Row sanitizers buildChatContextJson shares
// ---------------------------------------------------------------------------

export const fields = (row: unknown) => (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;

/** Longest screening value: the longest option is 18 characters. */
const MAX_SCREENING_VALUE = 32;

export function screeningRows(raw: unknown): Array<Pick<ApiScreening, 'screeningKey' | 'value'>> {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => {
    const { screeningKey, value } = fields(row);
    if (typeof screeningKey !== 'string' || !(SCREENING_KEYS as readonly string[]).includes(screeningKey)) return [];
    if (typeof value !== 'string') return [];
    // A number goes on whole, whatever its length, and screeningsToInputs reads it as it does for the
    // plan: one reading, so a pack-years answer over 200 counts in both (US-06 AC14, US-15 AC90).
    if (screeningRange(screeningKey)) return [{ screeningKey, value }];
    return value.length > MAX_SCREENING_VALUE ? [] : [{ screeningKey, value }];
  });
}
