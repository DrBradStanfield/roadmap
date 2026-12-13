// One list for each door's return type and the generated readers.
export const cloudWords = {
  cloudRefresh: ['changed', 'same'],
  cloudFlush: ['saved', 'failed'],
  cloudClose: ['none', 'closed', 'copied', 'unreachable'],
  cloudEraseHeld: ['none', 'transient', 'definite', 'unknown', 'expired'],
} as const;

export type CloudWord<K extends keyof typeof cloudWords> = typeof cloudWords[K][number];
