import type { FormOption } from './input-form';

/** Chat uses neutral labels for stored statin and GLP-1 escalation answers (US-06 AC12). */
export function escalationOptions(): FormOption[] {
  return [
    { value: 'not_yet', label: 'Not tried' },
    { value: 'not_tolerated', label: "Didn't tolerate" },
  ];
}
