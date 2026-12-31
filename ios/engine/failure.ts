import { RecordShapeError } from '../../packages/health-core/src/migrate';
import type { REMINDER_REFUSAL } from './contract-reminder-refusal';
import type { CLOUD_REASON, FAILURE } from './contract';
import { Refusal } from './my-data';
import type * as z from '../../packages/health-core/src/zod';

type Failure = z.infer<typeof FAILURE> & z.infer<typeof REMINDER_REFUSAL>;

/** `eraseHeldWords` is only for the failed news. The envelope never sends it. */
export class CloudFailure extends Error {
  constructor(readonly reason: z.infer<typeof CLOUD_REASON>, message: string, readonly eraseHeldWords?: string, readonly switchMessage?: string) {
    super(message);
  }
}

// Refusal words are for the person. Swift supplies the cloud wording. Fault messages are for code only.
// Never throw, even for an error that cannot be read.
export function failureOf(error: unknown): Failure {
  try {
    if (error instanceof Refusal) {
      return { kind: 'refused', ok: false, reason: error.reason, message: error.message,
        ...(error.existingId !== undefined && { existingId: error.existingId }),
        ...(error.reminderHeader && { reminderHeader: error.reminderHeader }) };
    }
    if (error instanceof CloudFailure) {
      return { kind: 'cloud', ok: false, reason: error.reason, message: error.message, ...(error.switchMessage && { switchMessage: error.switchMessage }) };
    }
    const reason = error instanceof SyntaxError || error instanceof RecordShapeError ? 'invalid-record' : 'engine-error';
    return { kind: 'failed', ok: false, reason, message: String(error) };
  } catch {
    return { kind: 'failed', ok: false, reason: 'engine-error', message: UNREADABLE_ERROR };
  }
}

export const UNREADABLE_ERROR = 'The engine threw something it could not read.';
