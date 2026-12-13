// US-25 AC70. The bare words the cloud doors answer. One list types each door's return in cloud.ts
// and declares its generated reader (contract-reader-answers.ts), so the two cannot drift. Its own
// file so the generators read the lists without loading the cloud session and all it imports.
export const cloudWords = {
  synced: ['', 'read'],
  cloudRefresh: ['changed', 'same'],
  cloudFlush: ['saved', 'failed'],
  // 'none': no open session (an open still in flight, or none), so nothing to copy (review F6);
  // 'closed': closed without a copy down; 'copied': the cloud record was merged onto the phone;
  // 'unreachable': the cloud could not be read for it. A cloud switch stops on 'unreachable' and
  // never on 'none' (AC11n, CloudSync.disconnectOutcome).
  cloudClose: ['none', 'closed', 'copied', 'unreachable'],
  // Of an erase made here (AC16i, AC35): 'none', nothing unsent; 'transient', unsent over a failure
  // that may pass; 'definite', the provider refused it and none of it reached the cloud; 'unknown',
  // it may have; 'expired', unsent for 24 hours.
  cloudEraseHeld: ['none', 'transient', 'definite', 'unknown', 'expired'],
} as const;

export type CloudWord<K extends keyof typeof cloudWords> = typeof cloudWords[K][number];

/** Every word `failureKind` answers. SyncProblem.Kind holds each one (sync-problem-kinds.test.ts). */
export const FAILURE_KINDS = ['sign-in', 'too-new', 'storage-full', 'unreachable'] as const;
