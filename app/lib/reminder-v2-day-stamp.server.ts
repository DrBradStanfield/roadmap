import { requireAdmin } from './reminder-v2.server';
import { ISO_DATE } from '../../packages/health-core/src/measurement-history';

async function readStamp(id: string): Promise<string | null> {
  const { data, error } = await requireAdmin()
    .from('reminder_optin_v2')
    .select('attempting_on')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`reminder_optin_v2 day-stamp read failed: ${error.message}`);
  if (!data) throw new Error('reminder_optin_v2 day-stamp: row gone');
  return (data.attempting_on as string | null) ?? null;
}

// Two writers can both read back today. Check stillHoldsLock before each send.
// Send only on 'stamped'. Never clear the stamp, even on provider error.
export async function stampReminderDay(id: string, today: string): Promise<'stamped' | 'attempted-today'> {
  // Only a date may enter the PostgREST .or() filter.
  if (!ISO_DATE.test(today)) throw new Error('reminder_optin_v2 day-stamp: malformed date');
  const stamped = await readStamp(id);
  if (stamped !== null && stamped >= today) return 'attempted-today';

  // Guard the update so a late write cannot move a later stamp back.
  // PostgREST needs a separate read here. Do not chain .select().
  const { error } = await requireAdmin()
    .from('reminder_optin_v2')
    .update({ attempting_on: today })
    .eq('id', id)
    .or(`attempting_on.is.null,attempting_on.lt.${today}`);
  if (error) throw new Error(`reminder_optin_v2 day-stamp write failed: ${error.message}`);

  const after = await readStamp(id);
  if (after !== null && after > today) return 'attempted-today';
  if (after !== today) throw new Error('reminder_optin_v2 day-stamp did not read back');
  // If last_sent fails to record after sending, the email can repeat tomorrow.
  return 'stamped';
}
