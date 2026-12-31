import { requireAdmin } from './reminder-v2.server';
import { safeErrorWords } from './safe-error-fields.server';
import { ISO_DATE } from '../../packages/health-core/src/measurement-history';

async function readRow(id: string): Promise<{ stamp: string | null; off: boolean }> {
  const { data, error, status } = await requireAdmin()
    .from('reminder_optin_v2')
    .select('attempting_on, schedule')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`reminder_optin_v2 day-stamp read failed: ${safeErrorWords(error, status)}`);
  if (!data) throw new Error('reminder_optin_v2 day-stamp: row gone');
  return { stamp: (data.attempting_on as string | null) ?? null, off: (data.schedule as unknown[]).length === 0 };
}

// Two writers can both read back today. Check stillHoldsLock before each send.
// Send only on 'stamped'. Never clear the stamp, even on provider error.
export async function stampReminderDay(id: string, today: string): Promise<'stamped' | 'attempted-today' | 'switched-off'> {
  // Only a date may enter the PostgREST .or() filter.
  if (!ISO_DATE.test(today)) throw new Error('reminder_optin_v2 day-stamp: malformed date');
  const before = await readRow(id);
  if (before.off) return 'switched-off';
  if (before.stamp !== null && before.stamp >= today) return 'attempted-today';

  // Guard the update so a late write cannot move a later stamp back.
  // PostgREST needs a separate read here. Do not chain .select().
  const { error, status } = await requireAdmin()
    .from('reminder_optin_v2')
    .update({ attempting_on: today })
    .eq('id', id)
    .or(`attempting_on.is.null,attempting_on.lt.${today}`);
  if (error) throw new Error(`reminder_optin_v2 day-stamp write failed: ${safeErrorWords(error, status)}`);

  const after = await readRow(id);
  if (after.off) return 'switched-off';
  if (after.stamp !== null && after.stamp > today) return 'attempted-today';
  if (after.stamp !== today) throw new Error('reminder_optin_v2 day-stamp did not read back');
  // If last_sent fails to record after sending, the email can repeat tomorrow.
  return 'stamped';
}
