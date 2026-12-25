
export type DeleteStep = 'idle' | 'confirming' | 'deleting' | 'failed';
export function deleteTransition(state: DeleteStep, event: 'press' | 'settled' | 'refused'): DeleteStep {
  if (event === 'press') return state === 'confirming' || state === 'deleting' ? 'deleting' : 'confirming';
  return state === 'deleting' ? (event === 'settled' ? 'idle' : 'failed') : state;
}

export type OriginalView = 'idle' | 'opening' | 'failed';
export function originalTransition(state: OriginalView, event: 'open' | 'opened' | 'missing'): OriginalView {
  if (event === 'open') return state === 'opening' ? state : 'opening';
  return state === 'opening' ? (event === 'opened' ? 'idle' : 'failed') : state;
}
