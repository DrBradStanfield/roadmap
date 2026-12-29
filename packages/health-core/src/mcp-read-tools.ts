import { isActive, isCoreRow, labRowSlot } from './blood-tests';
import { countedScreenings } from './file-inputs';
import { dayOf } from './merge';
import { labSlotKey, looseFold } from './lab-catalog';
import { latestActivePerMetric } from './measurement-history';
import { planCurrentRows } from './day-readings';
import { resolveCoreMetricName } from './lab-extraction';
import { computePlan, PlanError, planPayload } from './plan';
import { BLOOD_PRESSURE_NAMES } from './record-edits';
import { CORE_BLOOD_UNITS, type RoadmapFile } from './roadmap-file';
import { CANONICAL_UNITS } from './units';
import type * as z from './zod-classic';
import type { readRecordInput, ToolOutcome } from './mcp-tool-contract';

const BOOKKEEPING = ['createdAt', 'updatedAt', 'lamport', 'fieldStamps', 'externalId'] as const;
type Plain<T> = Omit<T, (typeof BOOKKEEPING)[number]>;

function plain<T extends object>(row: T): Plain<T> {
  const copy = { ...row } as Record<string, unknown>;
  for (const key of BOOKKEEPING) delete copy[key];
  return copy as Plain<T>;
}

/**
 * Keep the reminder email and token private. The token can cancel reminders.
 * Return a copy so callers never hold the store’s record. Nested values may still be shared.
 */
export function redactRecord(file: RoadmapFile) {
  const {
    medicationRecords: _records, medicationDecisions: _decisions,
    meta: _meta, reminderOptIn: _optIn, reminderPreferences: _prefs, recommendationSnapshots: _snapshots, erasedRows: _erased,
    profile, screenings, screeningHistory, measurements, labValues, medications, medicationHistory, supplements, supplementHistory, documents, ...rest
  } = file;
  const { reportEmailCaptured: _emailFlag, inbox: _inbox, ...shownProfile } = plain(profile);
  // Mark the rows the plan counts by position. A reused id must never make a second row current.
  // Blood pressure needs the newest complete pair. A null status is inactive.
  const currentMeasurements = new Set(planCurrentRows(measurements.flatMap((m, at) => (isActive(m) ? [{ ...m, at }] : []))).map((r) => r.at));
  // The plan counts a core lab row only in its core unit.
  const counted = labValues.flatMap((l, at) => (isCoreRow(l) && l.unit !== CORE_BLOOD_UNITS[l.metricName] ? [] : [{ ...l, metricType: labRowSlot(l), at }]));
  const currentLabs = new Set(latestActivePerMetric(counted).map((r) => r.at));
  return {
    ...rest,
    profile: shownProfile,
    screenings: plain(countedScreenings(screenings, screeningHistory)),
    screeningHistory: (screeningHistory ?? []).map(plain),
    // Keep row ids for correct_value even though sync fields are private.
    measurements: measurements.map((row, at) => ({ ...plain(row), current: currentMeasurements.has(at) })),
    labValues: labValues.map((row, at) => ({ ...plain(row), current: currentLabs.has(at) })),
    medications: medications.map(plain),
    // History row updatedAt is when the change happened, so it stays.
    medicationHistory: medicationHistory.map((row) => ({ ...plain(row), updatedAt: row.updatedAt })),
    supplements: supplements.map(plain),
    supplementHistory: supplementHistory.map((row) => ({ ...plain(row), updatedAt: row.updatedAt })),
    documents: documents.filter((d) => !d.deleted).map(({ id, title, type, date, sourceFileName, extractedText }) =>
      ({ id, title, type, date, sourceFileName: sourceFileName ?? null, extractedText })),
  };
}

function matchesMetric(name: string, query: string): boolean {
  return name.toLowerCase() === query || resolveCoreMetricName(name) === query || labSlotKey(name) === query;
}

/** Profile, medications, supplements and screenings are never filtered out, or the plan becomes unreadable. */
export function readRecord(file: RoadmapFile, request: z.infer<typeof readRecordInput>): ToolOutcome {
  const record = redactRecord(file);
  const metric = request.metric ? resolveCoreMetricName(request.metric) ?? labSlotKey(request.metric) : undefined;
  const pressure = request.metric !== undefined && BLOOD_PRESSURE_NAMES.has(looseFold(request.metric));
  const halfOfPressure = (type: string) => pressure && (type === 'systolic_bp' || type === 'diastolic_bp');
  const since = request.since;
  const keep = (row: { recordedAt?: string | null }) => !since || dayOf(row.recordedAt ?? '') >= since;

  const filtered = {
    ...record,
    measurements: record.measurements.filter((m) => (!metric || matchesMetric(m.metricType, metric) || halfOfPressure(m.metricType)) && keep(m)),
    labValues: record.labValues.filter((l) => (!metric || matchesMetric(l.metricName, metric)) && keep(l)),
    // A single-metric lookup does not need the user’s documents.
    documents: metric ? [] : record.documents,
    units: CANONICAL_UNITS,
  };
  return okJson(filtered);
}

export function getPlan(file: RoadmapFile, now: string): ToolOutcome {
  try {
    return okJson(planPayload(computePlan(file, new Date(now))));
  } catch (error) {
    if (error instanceof PlanError) return { status: 'rejected', text: `${error.message}. ${error.hint}` };
    throw error;
  }
}

// Older clients read the same answer as JSON text.
function okJson(data: unknown): ToolOutcome {
  return { status: 'ok', text: JSON.stringify(data), data };
}
