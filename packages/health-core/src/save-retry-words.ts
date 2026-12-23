// Keep this file a leaf so the server's event schema can import it without the record engine.
export const SAVE_RETRY_TRIGGERS = ['online', 'focus'] as const;
export const SAVE_RETRY_OUTCOMES = ['landed', 'failed'] as const;
export interface SaveRetry {
  trigger: (typeof SAVE_RETRY_TRIGGERS)[number];
  outcome: (typeof SAVE_RETRY_OUTCOMES)[number];
}
