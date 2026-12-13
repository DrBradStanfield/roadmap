// US-25 AC76. A schema refusal precedes migration. Never round or default the
// erase count on an unchecked record. Only a higher count can end consent.
import * as z from '../../packages/health-core/src/zod';
import { MAX_COUNTER } from '../../packages/health-core/src/migrate';
import { CURRENT_SCHEMA_VERSION } from '../../packages/health-core/src/roadmap-file';

const schemaVersion = z.int().check(z.gt(CURRENT_SCHEMA_VERSION));
const eraseEpoch = z.int().check(z.gte(0), z.lte(MAX_COUNTER));
export const newerRecord = z.object({ schemaVersion, meta: z.object({ eraseEpoch }) });

const header = z.object({ schemaVersion, eraseEpoch }).check(z.meta({ id: 'ReminderHeader' }));
export const REMINDER_REFUSAL = z.object({ reminderHeader: z.optional(header) }).check(z.meta({ id: 'ReminderRefusal' }));
export type ReminderHeader = z.infer<typeof header>;
