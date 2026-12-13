// A door's failure (contract.ts FAILURE, I-10), for every door that answers the envelope: the
// sync and Promise doors through bundle.ts, the settle doors through app-doors.ts `settle`.
import { RecordShapeError } from '../../packages/health-core/src/migrate';
import type { REMINDER_REFUSAL } from './contract-reminder-refusal';
import type { CLOUD_REASON, FAILURE } from './contract';
import { Refusal } from './my-data';
import type * as z from '../../packages/health-core/src/zod';

type Failure = z.infer<typeof FAILURE> & z.infer<typeof REMINDER_REFUSAL>;

/** A cloud door's failure, which the envelope answers as `cloud` with this reason (US-25 AC52).
 *  `eraseHeldWords`: only for the failed news (US-10 AC23); the envelope never sends it. */
export class CloudFailure extends Error {
  constructor(readonly reason: z.infer<typeof CLOUD_REASON>, message: string, readonly eraseHeldWords?: string) {
    super(message);
  }
}

/** A door's failure. A Refusal is refused, its words for the person; a CloudFailure is cloud, its
 *  reason the cloud's (sign-in, unreachable...) for Swift to word (US-25 AC52); JSON that does not parse or a
 *  record that is not a record's shape is failed invalid-record (any SyntaxError, a non-record
 *  argument's too); anything else is failed engine-error. A fault's message is its exception text,
 *  for code only. It never throws: an error it cannot read is failed engine-error, fixed words. */
export function failureOf(error: unknown): Failure {
  try {
    if (error instanceof Refusal) {
      return { kind: 'refused', ok: false, reason: error.reason, message: error.message,
        ...(error.existingId !== undefined && { existingId: error.existingId }),
        ...(error.reminderHeader && { reminderHeader: error.reminderHeader }) };
    }
    if (error instanceof CloudFailure) return { kind: 'cloud', ok: false, reason: error.reason, message: error.message };
    const reason = error instanceof SyntaxError || error instanceof RecordShapeError ? 'invalid-record' : 'engine-error';
    return { kind: 'failed', ok: false, reason, message: String(error) };
  } catch {
    return { kind: 'failed', ok: false, reason: 'engine-error', message: UNREADABLE_ERROR };
  }
}

/** failureOf's message for an error it cannot read (no prototype, a toString that throws). */
export const UNREADABLE_ERROR = 'The engine threw something it could not read.';
