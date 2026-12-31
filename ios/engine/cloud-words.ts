// Keep in its own file so generators can read these lists without loading the cloud session.
export const cloudWords = {
  synced: ['', 'read'],
  cloudRefresh: ['changed', 'same'],
  cloudFlush: ['saved', 'failed'],
  // 'closed' means no copy down. 'copied' means merged onto the phone.
  // Stop a switch on 'unreachable', never on 'none' (no session or open still in flight).
  cloudClose: ['none', 'closed', 'copied', 'unreachable'],
  // 'none' means nothing unsent. 'transient' may pass. 'expired' means unsent for 24 hours.
  // 'definite' means none of the erase reached the cloud. 'unknown' means it may have.
  cloudEraseHeld: ['none', 'transient', 'definite', 'unknown', 'expired'],
} as const;

export type CloudWord<K extends keyof typeof cloudWords> = typeof cloudWords[K][number];

export const FAILURE_KINDS = ['sign-in', 'too-new', 'storage-full', 'unreachable', 'different-record'] as const;
