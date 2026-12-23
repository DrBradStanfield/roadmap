// The first read would overwrite an earlier remote change. Hold it until loaded.
// `counts: false` marks a late echo of an erase already shown.
export type HoldState = { phase: 'loading' | 'idle' } | { phase: 'loading-held' | 'held'; counts: boolean };

// `typing` protects an unsaved edit or unit switch a re-read would replace.
// Out-of-range values alone are `free`.
export type ProfileForm = 'free' | 'typing';

export type HoldEvent =
  | { type: 'arrived'; form: ProfileForm; counts: boolean }
  | { type: 'loaded' }
  // A save landed, refused a value or found nothing left to save.
  | { type: 'settled' }
  | { type: 'reread' }
  // The erase machine counts the erase, so its read clears the hold uncounted.
  | { type: 'shows' };

export type HoldRead = 'own' | 'remote' | 'uncounted';

export interface HoldStep { state: HoldState; read: HoldRead | null }

const IDLE: HoldState = { phase: 'idle' };
const remoteRead = (counts: boolean): HoldRead => (counts ? 'remote' : 'uncounted');
const isLoading = (state: HoldState) => state.phase === 'loading' || state.phase === 'loading-held';

export function transition(state: HoldState, event: HoldEvent): HoldStep {
  switch (event.type) {
    case 'arrived': {
      // A late erase echo must never cancel a pending count.
      const counts = event.counts || ('counts' in state && state.counts);
      if (isLoading(state)) return { state: { phase: 'loading-held', counts }, read: null };
      if (event.form === 'typing') return { state: { phase: 'held', counts }, read: null };
      return { state: IDLE, read: remoteRead(counts) };
    }
    case 'loaded':
      if (state.phase === 'loading-held') return { state: IDLE, read: remoteRead(state.counts) };
      return { state: state.phase === 'loading' ? IDLE : state, read: null };
    case 'settled':
      return state.phase === 'held' ? { state: IDLE, read: remoteRead(state.counts) } : { state, read: null };
    case 'reread':
      if (isLoading(state)) return { state, read: 'own' };
      return { state: IDLE, read: state.phase === 'held' ? remoteRead(state.counts) : 'own' };
    case 'shows':
      return { state: isLoading(state) ? { phase: 'loading' } : IDLE, read: 'own' };
  }
}

// Route every full re-read through the relay so a held change applies once.
// `remote` includes another writer's change. `counts` defaults to `remote` in the reader.
export function createRemoteChangeRelay<T>(apply: (remote: boolean, counts?: boolean) => T) {
  let state: HoldState = { phase: 'loading' };
  const run = (read: HoldRead): T => {
    switch (read) {
      case 'own': return apply(false);
      case 'remote': return apply(true);
      case 'uncounted': return apply(true, false);
    }
  };
  const send = (event: HoldEvent): HoldRead | null => {
    const step = transition(state, event);
    state = step.state;
    return step.read;
  };
  const sendAndRun = (event: HoldEvent): void => { const read = send(event); if (read !== null) run(read); };
  return {
    arrived(form: ProfileForm, counts = true): void { sendAndRun({ type: 'arrived', form, counts }); },
    loaded(): void { sendAndRun({ type: 'loaded' }); },
    settled(): void { sendAndRun({ type: 'settled' }); },
    reread(): T { return run(send({ type: 'reread' }) ?? 'own'); },
    shows(): T { return run(send({ type: 'shows' }) ?? 'own'); },
    // Only a change waiting for a profile save, excluding initial load.
    holding(): boolean { return state.phase === 'held'; },
  };
}
