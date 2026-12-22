
export type DeleteStep = 'idle' | 'confirming' | 'deleting';
export function deleteTransition(state: DeleteStep, event: 'press' | 'settled'): DeleteStep {
  if (event === 'press') return state === 'idle' ? 'confirming' : state === 'confirming' ? 'deleting' : state;
  return state === 'deleting' ? 'idle' : state;
}

export type OriginalView = 'idle' | 'opening' | 'failed';
export function originalTransition(state: OriginalView, event: 'open' | 'opened' | 'missing'): OriginalView {
  if (event === 'open') return state === 'opening' ? state : 'opening';
  return state === 'opening' ? (event === 'opened' ? 'idle' : 'failed') : state;
}
