import type { ToolOutcome, updateProfileInput } from './mcp-tool-contract';
import { PROFILE_FIELDS } from './profile-fields';
import { oneLine } from './one-line';
import { readableView } from './readable-rows';
import type { RoadmapFile, RoadmapProfile } from './roadmap-file';
import { stampProfile } from './state-edits';
import { BIRTH_IN_FUTURE, birthInFuture, healthInputSchemaAt } from './validation';
import { zod3Message } from './zod-message';
import type * as z from './zod';

function profileFault(
  file: RoadmapFile,
  request: Partial<Record<(typeof PROFILE_FIELDS)[number], unknown>>,
  now: string,
): { field: (typeof PROFILE_FIELDS)[number]; message: string; reason: 'invalid-value' | 'out-of-range' } | undefined {
  const { shape } = healthInputSchemaAt(now);
  for (const field of PROFILE_FIELDS) {
    if (request[field] === undefined) continue;
    const parsed = shape[field].safeParse(request[field], { error: zod3Message });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const reason = issue?.code === 'invalid_type' || issue?.code === 'invalid_value' ? 'invalid-value' : 'out-of-range';
      return { field, message: `${oneLine(issue?.message ?? 'out of range')}.`, reason };
    }
  }
  if (request.birthYear === undefined && request.birthMonth === undefined) return undefined;
  const year = (request.birthYear ?? file.profile.birthYear) as number | null | undefined; // null: cleared
  const month = (request.birthMonth ?? file.profile.birthMonth ?? 1) as number;
  if (year == null || !birthInFuture(year, month, now)) return undefined;
  return { field: request.birthMonth === undefined ? 'birthYear' : 'birthMonth', message: BIRTH_IN_FUTURE, reason: 'out-of-range' };
}

/**
 * Preserve unknown fields. Each field merges last-write-wins.
 * The hosted server requires `expected` to replace a held value. It is optional here.
 */
export function updateProfile(
  file: RoadmapFile,
  request: z.infer<typeof updateProfileInput>,
  now: string,
): ToolOutcome {
  const named = PROFILE_FIELDS.filter((field) => request[field] !== undefined);
  if (named.length === 0) {
    return { status: 'rejected', reason: 'malformed', text: `Name at least one of ${PROFILE_FIELDS.join(', ')}. Nothing was written.` };
  }

  const stored = file.profile;
  for (const field of PROFILE_FIELDS) {
    const claim = request.expected?.[field] ?? undefined;
    if (request.expected && field in request.expected && claim !== (stored[field] ?? undefined)) {
      // Never echo the stored value on mismatch so a wrong guess cannot read the record.
      return { status: 'rejected', reason: 'value-changed', text: `The record does not hold the ${field} you expected. Read the record, then update. Nothing was written.` };
    }
  }

  // Must run after `expected` checks because `profileFault` reads stored birth fields.
  const fault = profileFault(file, request, now);
  // The iPhone shows message as written. The agent also gets the field key.
  if (fault) return { status: 'rejected', reason: fault.reason, text: `${fault.field}: ${fault.message} Nothing was written.`, message: fault.message };

  // Stamp only changed fields one past the copy read. Using the file clock would
  // make connector writes beat concurrent app writes regardless of wall time.
  const changed = named.filter((field) => request[field] !== stored[field]);
  if (changed.length === 0) {
    return { status: 'ok', text: 'The record already says that. Nothing was written.', data: { changed: [] } };
  }

  // Never echo a stored value this app cannot read.
  const shown = readableView(file).file.profile;
  const hidden = (field: (typeof PROFILE_FIELDS)[number]) => stored[field] != null && shown[field] === undefined;
  return {
    status: 'ok',
    file: stampProfile(file, Object.fromEntries(changed.map((field) => [field, request[field]])) as Partial<RoadmapProfile>, now),
    text: changed.map((field) => `${field}: ${hidden(field) ? 'a value this app cannot read' : shown[field] ?? 'not set'} → ${request[field]}`).join('\n'),
    data: {
      changed: changed.map((field) => ({ field, from: hidden(field) ? null : shown[field] ?? null, to: request[field] as string | number })),
    },
  };
}
