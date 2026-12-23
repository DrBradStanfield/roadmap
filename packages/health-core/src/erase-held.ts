// An unreadable Google Drive copy holds the save on the device.
// Set eraseHeld only when the save carries an erase the readable copies lack.
export type HeldCause = 'too-new' | 'damaged';

export const withHeld = <E extends Error>(error: E, cause: HeldCause | null): E => (cause ? Object.assign(error, { eraseHeld: cause }) : error);

export function heldErase(error: unknown): HeldCause | null {
  if (!(error instanceof Error)) return null;
  const cause = (error as { eraseHeld?: unknown }).eraseHeld;
  return cause === 'too-new' || cause === 'damaged' ? cause : null;
}

/** First sentence alone, for the web's one-line status bar. */
export const eraseHeldLead = (provider: string): string => `Your erase has not reached ${provider} yet.`;

/** `provider` is the provider's full name. */
export function eraseHeldWords(cause: HeldCause, provider: string): string {
  const lead = eraseHeldLead(provider);
  return cause === 'too-new'
    ? `${lead} A newer version of this app wrote a copy of your record there. Update the app to send the erase. Until then, the copy in ${provider} is unchanged.`
    : `${lead} A copy of your record there cannot be read, so saving is paused. The copy in ${provider} is unchanged.`;
}
