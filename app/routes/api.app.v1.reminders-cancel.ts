/** POST /api/app/v1/reminders-cancel: the iPhone erase stops its record's email reminders, behind App Attest (US-25 AC16c; app-reminder-cancel.server.ts). */
import { postOnly } from '../lib/app-routes.server';
import { appReminderCancel } from '../lib/app-reminder-cancel.server';

export const loader = () => postOnly();
export const action = ({ request }: { request: Request }) => appReminderCancel(request);
