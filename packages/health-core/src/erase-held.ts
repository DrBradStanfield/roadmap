/**
 * A save held on the device by a Google Drive copy this app cannot read, while the
 * record carries an erase the readable copies do not have (US-10 AC23). The refusal
 * drive-rest-record.ts throws carries `held` and `eraseAhead`; the web's save state
 * and the iPhone engine's failed news read them through `heldErase`, and both say
 * `eraseHeldWords`, so the two apps show one text.
 */

/** Which copy holds the save: one a newer app wrote, or one that cannot be read. */
export type HeldCause = 'too-new' | 'damaged';

/** The data on the hold's refusal. `eraseAhead`: the record's erase epoch is above the readable copies'. */
export interface HeldSave { held: HeldCause; eraseAhead: boolean }

/** The refusal, with the hold's data on it. */
export const withHeld = <E extends Error>(error: E, data: HeldSave): E => Object.assign(error, data);

/** The cause of a held save whose record carries an erase the readable copies lack; null for any other failure. */
export function heldErase(error: unknown): HeldCause | null {
  if (!(error instanceof Error)) return null;
  const { held, eraseAhead } = error as Partial<HeldSave>;
  return eraseAhead === true && (held === 'too-new' || held === 'damaged') ? held : null;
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
