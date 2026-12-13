/**
 * A save held on the device by a Google Drive copy this app cannot read, while the
 * record carries an erase the readable copies do not have (US-10 AC23). The refusal
 * drive-rest-record.ts throws for an ordinary save carries `eraseHeld`; the web's save state
 * and the iPhone engine's failed news read it through `heldErase`, and both say
 * `eraseHeldWords`, so the two apps show one text.
 */

/** Which copy holds the save: one a newer app wrote, or one that cannot be read. */
export type HeldCause = 'too-new' | 'damaged';

/** The refusal, carrying `eraseHeld` when the save's erase is ahead of the readable copies; null leaves it plain. */
export const withHeld = <E extends Error>(error: E, cause: HeldCause | null): E => (cause ? Object.assign(error, { eraseHeld: cause }) : error);

/** The cause of a held save whose record carries an erase the readable copies lack; null for any other failure. */
export function heldErase(error: unknown): HeldCause | null {
  if (!(error instanceof Error)) return null;
  const cause = (error as { eraseHeld?: unknown }).eraseHeld;
  return cause === 'too-new' || cause === 'damaged' ? cause : null;
}

/** The first sentence alone: the web's one-line status bar, which cannot hold the rest. */
export const eraseHeldLead = (provider: string): string => `Your erase has not reached ${provider} yet.`;

/** What the status says while such a save is held. `provider` is the provider's full name. */
export function eraseHeldWords(cause: HeldCause, provider: string): string {
  const lead = eraseHeldLead(provider);
  return cause === 'too-new'
    ? `${lead} A newer version of this app wrote a copy of your record there. Update the app to send the erase. Until then, the copy in ${provider} is unchanged.`
    : `${lead} A copy of your record there cannot be read, so saving is paused. The copy in ${provider} is unchanged.`;
}
