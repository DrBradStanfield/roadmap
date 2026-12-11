// A document's two flows on its page (US-14 AC9): delete, and "View original file". Two states, because a person
// may view the original while a delete waits for its confirm. Pure, for every client: the web's DocumentLightbox
// runs them, and __fixtures__/document-original-cases.json holds each state x event, so a native client can replay it.

/** Delete asks once, then writes; any answer, a throw included, ends the write (US-14 AC9). */
export type DeleteStep = 'idle' | 'confirming' | 'deleting';
export function deleteTransition(state: DeleteStep, event: 'press' | 'settled'): DeleteStep {
  if (event === 'press') return state === 'idle' ? 'confirming' : state === 'confirming' ? 'deleting' : state;
  return state === 'deleting' ? 'idle' : state;
}

/** "View original file": reading, then opened, or failed with its notice (US-14 AC9). */
export type OriginalView = 'idle' | 'opening' | 'failed';
export function originalTransition(state: OriginalView, event: 'open' | 'opened' | 'missing'): OriginalView {
  if (event === 'open') return state === 'opening' ? state : 'opening';
  return state === 'opening' ? (event === 'opened' ? 'idle' : 'failed') : state;
}
