/**
 * US-09 AC76: one set of sync status words for both clients. The web draws them from here
 * (widget-src/standalone/sync-control.tsx); the iPhone keeps its own Swift literals
 * (SyncStatusText.swift, SyncProblem.swift, OAuthClient.swift, the "Sign in again" rows),
 * pinned to these through the shared constants table (shared-constants.test.ts,
 * SharedConstantsTableTests.swift). `provider` is the provider's full name ("Google Drive");
 * `place` is where the unsynced changes wait.
 */
export const PLACE = { web: 'this browser', phone: 'this iPhone' } as const;
type Place = (typeof PLACE)[keyof typeof PLACE];

export const SAVING_TO = (provider: string) => `Saving to ${provider}…`;
export const SYNCED_TO = (provider: string) => `Synced to ${provider}`;
export const NOT_SYNCED = 'Not synced yet.';
/** The web's one-line bar while its own copy holds changes not synced. */
export const NOT_SYNCED_ON = (place: Place) => `${NOT_SYNCED} Your changes are on ${place}.`;

/** A sign-in that ended: the button, and the line that says why. */
export const SIGN_IN_AGAIN = (provider: string) => `Sign in to ${provider} again`;
export const SIGN_IN_TO_KEEP_SYNCING = 'Sign in again to keep syncing.';

/** A provider that did not answer: the headline, and where the changes wait meanwhile. The iPhone
 *  says the two as one sentence, the headline ending in a full stop. */
export const NOT_REACHED = (provider: string) => `${provider} could not be reached`;
export const CHANGES_WAIT_ON = (place: Place) => `Your changes are on ${place}, and go up when it answers.`;
