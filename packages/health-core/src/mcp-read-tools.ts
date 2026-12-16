/**
 * The two read tools, `read_record` and `get_plan`, as pure functions, and the
 * redaction a read applies. Split out of `mcp-tools.ts`, which runs every tool.
 */
import { isActive, isCoreRow, labRowSlot } from './blood-tests';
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

/** Per-row sync bookkeeping and device identifiers: the merge's, never what the record says. */
const BOOKKEEPING = ['createdAt', 'updatedAt', 'lamport', 'fieldStamps', 'externalId'] as const;
type Plain<T> = Omit<T, (typeof BOOKKEEPING)[number]>;

function plain<T extends object>(row: T): Plain<T> {
  const copy = { ...row } as Record<string, unknown>;
  for (const key of BOOKKEEPING) delete copy[key];
  return copy as Plain<T>;
}

/**
 * The record an assistant reads (US-32 AC41): what it says, and nothing it
 * needs only to sync. `meta` is clocks and a device id; the reminder opt-in
 * holds a capability token that can cancel someone's reminders (agent-access
 * rule 12) and an email address; reminder settings, recommendation
 * snapshots and the erase list (`erasedRows`, US-09 AC23) are the app's own,
 * and so is `profile.reportEmailCaptured`. Row
 * ids stay, because `correct_value` takes them. Each measurement and lab row
 * says whether it is `current`: the row the plan counts for its metric, by the
 * plan's own rule, so two active rows in one slot never leave a reader guessing
 * without `createdAt`. A deleted document is gone, text and all. Always a copy:
 * the caller must never be holding the store's own object.
 */
export function redactRecord(file: RoadmapFile) {
  const {
    medicationRecords: _records, medicationDecisions: _decisions,
    meta: _meta, reminderOptIn: _optIn, reminderPreferences: _prefs, recommendationSnapshots: _snapshots, erasedRows: _erased,
    profile, screenings, screeningHistory, measurements, labValues, medications, medicationHistory, supplements, supplementHistory, documents, ...rest
  } = file;
  const { reportEmailCaptured: _emailFlag, ...shownProfile } = plain(profile);
  // By position, never by id: a reused id must not make a second row current.
  // Blood pressure: the newest complete reading's two rows (US-07 AC30). A null status is not active, as the plan reads it (AC41a).
  const currentMeasurements = new Set(planCurrentRows(measurements.flatMap((m, at) => (isActive(m) ? [{ ...m, at }] : []))).map((r) => r.at));
  // A core row counts only in its core unit, as the plan reads it (US-66 AC7).
  const counted = labValues.flatMap((l, at) => (isCoreRow(l) && l.unit !== CORE_BLOOD_UNITS[l.metricName] ? [] : [{ ...l, metricType: labRowSlot(l), at }]));
  const currentLabs = new Set(latestActivePerMetric(counted).map((r) => r.at));
  return {
    ...rest,
    profile: shownProfile,
    screenings: plain(screenings),
    // Past screening tests (US-77): read only here; agents have no writer for them.
    screeningHistory: (screeningHistory ?? []).map(plain),
    measurements: measurements.map((row, at) => ({ ...plain(row), current: currentMeasurements.has(at) })),
    labValues: labValues.map((row, at) => ({ ...plain(row), current: currentLabs.has(at) })),
    medications: medications.map(plain),
    // A history row's `updatedAt` is when the change happened: the user's own history, so it stays.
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

/**
 * The record as JSON, filtered. `metric` narrows the two value arrays to one
 * test — by core metric name or catalogue key, so "LDL-C" and `ldl`, or
 * "Gamma GT" and `ggt`, are the same question, and blood pressure by its own
 * name is both halves —
 * and `since` drops rows recorded before that day. Everything else (profile,
 * medications, supplements, screenings, documents) comes back whole: a filter
 * that silently hid a medication would make the plan unreadable.
 */
export function readRecord(file: RoadmapFile, request: z.infer<typeof readRecordInput>): ToolOutcome {
  const record = redactRecord(file);
  const metric = request.metric ? resolveCoreMetricName(request.metric) ?? labSlotKey(request.metric) : undefined;
  // Blood pressure by its own name ("blood pressure", "BP") is its two rows (US-32 AC69).
  const pressure = request.metric !== undefined && BLOOD_PRESSURE_NAMES.has(looseFold(request.metric));
  const halfOfPressure = (type: string) => pressure && (type === 'systolic_bp' || type === 'diastolic_bp');
  const since = request.since;
  const keep = (row: { recordedAt?: string | null }) => !since || dayOf(row.recordedAt ?? '') >= since;

  const filtered = {
    ...record,
    measurements: record.measurements.filter((m) => (!metric || matchesMetric(m.metricType, metric) || halfOfPressure(m.metricType)) && keep(m)),
    labValues: record.labValues.filter((l) => (!metric || matchesMetric(l.metricName, metric)) && keep(l)),
    // A question about one metric is not a question about the user's documents,
    // and a lab PDF's row list is the biggest thing in the record.
    documents: metric ? [] : record.documents,
    // The rows carry a bare number, so the read says what those numbers are in.
    units: CANONICAL_UNITS,
  };
  return okJson(filtered);
}

/** The plan, in the same JSON shape `get-plan.ts --json` prints (US-30 AC3). */
export function getPlan(file: RoadmapFile, now: string): ToolOutcome {
  try {
    return okJson(planPayload(computePlan(file, new Date(now))));
  } catch (error) {
    if (error instanceof PlanError) return { status: 'rejected', text: `${error.message}. ${error.hint}` };
    throw error;
  }
}

/** A read's answer: the same payload as data, and as the JSON older clients read. */
function okJson(data: unknown): ToolOutcome {
  return { status: 'ok', text: JSON.stringify(data), data };
}
