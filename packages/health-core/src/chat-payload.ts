// Keep free of plan-engine imports so clients can build payloads without bundling it.
import type { ChatContextPayload } from './chat-context';
import type { CreatinineDay, HealthInputs } from './types';
import type { UnitSystem } from './units';
import { AGREED_NOT_HAVING } from './screening-rules';
import { SCREENING_KEYS } from './upsert-schemas';
import { savedDoseMg, savedUnitWords } from './chat-edit-dose';
import { screeningRange, screeningsToInputs, type ApiMedication, type ApiScreening } from './mappings';
import { buildMeasurementHistory, newestExactPoint, HISTORY_CAP_PER_METRIC, type MeasurementHistoryMap } from './measurement-history';
import type { Comparator } from './lab-limits';

// An older app sends the stored word without checking its stamps, so the server takes only this spelling.
const AGREED_CHECKED = `${AGREED_NOT_HAVING}:checked`;
// For rows whose stamps were just checked. The browser's stored chat copy holds this spelling too.
export const markChecked = <T extends { value: string }>(rows: readonly T[]): T[] => rows.map((r) => (r?.value === AGREED_NOT_HAVING ? { ...r, value: AGREED_CHECKED } : r));

// Brad's server never learns that the potassium is high. Only a chat on the person's own key keeps the mark.
export function chatContextForServer<T extends object>(context: T): Omit<T, 'highPotassium'> {
  const { highPotassium: _kept, ...sent } = context as T & { highPotassium?: true };
  return sent;
}

export function chatContextOf(
  inputs: Partial<HealthInputs> & CreatinineDay,
  unitSystem: UnitSystem,
  medications: ApiMedication[],
  screenings: ApiScreening[],
  dated: Array<{ metricType: string; value: number; recordedAt?: string | null; comparator?: Comparator; id?: string; createdAt?: string; raisedBefore?: boolean }>,
): ChatContextPayload {
  const screeningRowsSent = markChecked(screenings.flatMap(r => (r && typeof r === 'object' ? [{ screeningKey: r.screeningKey, value: r.value }] : [])));
  const measurementHistory = withCreatinineDraft(buildMeasurementHistory(dated, HISTORY_CAP_PER_METRIC, new Date(), screeningsToInputs(screeningRows(screeningRowsSent)), inputs), inputs);
  // Send limits alone. A client that strips `limits` could pass off the
  // representative value as exact.
  const sent: Record<string, unknown> = { ...inputs };
  for (const field of Object.keys(inputs.limits ?? {})) delete sent[field];
  // The server reads the day from measurementHistory so the phone needn't allow this key.
  delete sent.creatinineDay;
  // Installed phones strip a key they do not know. This one already closes the same advice.
  if (inputs.highPotassium) sent.labEgfrOutdated = true;
  return {
    ...(sent as Partial<HealthInputs>),
    unitSystem,
    // Rows from localStorage may be anything. The dose goes in mg, and no unlisted word of its unit leaves the device.
    medications: medications.flatMap(m => (m && typeof m === 'object'
      ? [{ medicationKey: m.medicationKey, drugName: m.drugName, doseValue: savedDoseMg(m), ...(savedUnitWords(m) && { doseUnit: savedUnitWords(m) }) }] : [])),
    screenings: screeningRowsSent,
    ...(Object.keys(measurementHistory).length > 0 ? { measurementHistory } : {}),
  };
}

// A draft carries the client's day and must never displace a saved point.
function withCreatinineDraft(history: MeasurementHistoryMap, inputs: Partial<HealthInputs> & CreatinineDay): MeasurementHistoryMap {
  const { creatinine, creatinineDay } = inputs;
  if (creatinine === undefined || !creatinineDay || inputs.limits?.creatinine) return history;
  const series = history.creatinine ?? [];
  const newest = newestExactPoint(series);
  if (newest?.value === creatinine && newest.date === creatinineDay) return history;
  return { ...history, creatinine: [...series, { date: creatinineDay, value: creatinine, draft: true }] };
}


export const fields = (row: unknown) => (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;

const MAX_SCREENING_VALUE = 32;

export function screeningRows(raw: unknown): Array<Pick<ApiScreening, 'screeningKey' | 'value'>> {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => {
    const { screeningKey, value } = fields(row);
    if (typeof screeningKey !== 'string' || !(SCREENING_KEYS as readonly string[]).includes(screeningKey)) return [];
    if (typeof value !== 'string' || value === AGREED_NOT_HAVING) return [];
    if (value === AGREED_CHECKED) return [{ screeningKey, value: AGREED_NOT_HAVING }];
    // Keep the whole number so pack-years over 200 count as they do in the plan.
    if (screeningRange(screeningKey)) return [{ screeningKey, value }];
    return value.length > MAX_SCREENING_VALUE ? [] : [{ screeningKey, value }];
  });
}
