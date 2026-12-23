import { dayOf, daysBetween } from '../../packages/health-core/src/merge';
import type { GuardRefusal } from '../../packages/health-core/src/mcp-tools';
import { PROFILE_FIELDS } from '../../packages/health-core/src/profile-fields';
import type { FileLabValue, FileMeasurement, RoadmapFile } from '../../packages/health-core/src/roadmap-file';

// Older results are history. Keep them out of reach of agents to prevent silent falsification.
export const MAX_CORRECTION_AGE_DAYS = 90;

function findRow(file: RoadmapFile, id: string): FileMeasurement | FileLabValue | undefined {
  return file.measurements.find((m) => m.id === id) ?? file.labValues.find((l) => l.id === id);
}

// Both guards are mandatory on the hosted server.
// The CLI allows an optional `expectedValue` because a human is watching their own file.
export function checkCorrection(file: RoadmapFile, args: unknown, now: string): GuardRefusal | null {
  const request = (args ?? {}) as { id?: unknown; expectedValue?: unknown };
  if (typeof request.expectedValue !== 'number') {
    return {
      reason: 'malformed',
      text:
        'correct_value needs expectedValue on this server: the value you believe the row holds right now. ' +
        'Read the record, then correct. Nothing was written.',
    };
  }
  const row = typeof request.id === 'string' ? findRow(file, request.id) : undefined;
  if (!row) return null; // The tool layer handles missing rows.
  // Use UTC calendar days because the server has no user timezone.
  const age = daysBetween(dayOf(row.recordedAt ?? ''), dayOf(now));
  if (age > MAX_CORRECTION_AGE_DAYS) {
    return {
      reason: 'too-old',
      text:
        `That value was recorded ${age} days ago, and this server only corrects values from the last ` +
        `${MAX_CORRECTION_AGE_DAYS} days. Nothing was written. The user can correct older values in the app.`,
    };
  }
  return null;
}

// The profile is last-write-wins. There is no superseded copy to read back.
// `expected` stops an agent overwriting a value it never read.
export function checkProfileUpdate(args: unknown, file: RoadmapFile): GuardRefusal | null {
  const request = (args ?? {}) as Record<string, unknown>;
  const expected = (request.expected ?? {}) as Record<string, unknown>;
  const missing = PROFILE_FIELDS.filter(
    (field) => request[field] !== undefined && expected[field] === undefined && file.profile[field] != null,
  );
  if (missing.length === 0) return null;
  return {
    reason: 'malformed',
    text:
      `update_profile needs expected.${missing.join(', expected.')} on this server: the record already holds a value ` +
      'for each of those, and changing one needs the value you believe is there now. Read the record, then update. ' +
      'Nothing was written. (A field the record does not hold yet needs no expected value.)',
  };
}
