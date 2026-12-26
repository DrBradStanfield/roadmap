import { createContext, useContext, useEffect, useId, useLayoutEffect, useReducer, type ReactNode } from 'react';
import { KEEP_VALUE, REMOVE_ACTION, REMOVE_BODY, REMOVE_TITLE, REMOVE_VALUE } from '@roadmap/health-core/move-test-view';
import { RECORD_CHANGED_SINCE_ASKED } from '@roadmap/health-core/erase';
import { formatShortDate } from '../lib/constants';
import { getShownErase, removeSavedValues } from '../lib/roadmap-data';
import { transition, type Removal, type State, type Event } from '../lib/remove-value';
import { trackProductEvent } from '../lib/server-api';
import { useModalDialog } from '../lib/use-dialog';
import { SAVE_ERRORS } from '../lib/value-cell-state';

const Ask = createContext<((row: Removal) => void) | null>(null);

export function RemoveValue({ ids, label, value, day, dayId }: {
  ids: string[]; label: string; value: string; day: string; dayId: string;
}) {
  const ask = useContext(Ask);
  const id = useId();
  if (!ask) return null;
  return <button type="button" id={id} aria-labelledby={`${id} ${dayId}`} className="remove-value" aria-haspopup="dialog" onClick={e => ask({
    opener: e.currentTarget, ids, erase: getShownErase(), body: REMOVE_BODY(label, value, formatShortDate(day)),
  })}>{REMOVE_ACTION}</button>;
}

export function RemovalProvider({ children, erase, reread }: { children: ReactNode; erase: string; reread: () => Promise<void> }) {
  const [state, send] = useReducer(transition, { kind: 'idle' });
  useEffect(() => send({ type: 'keep' }), [erase]);
  const confirm = async () => {
    if (state.kind !== 'confirming') return;
    send({ type: 'confirm' });
    const { ids, erase } = state.row;
    const result = await removeSavedValues(ids, erase).catch(() => 'error' as const);
    if (result !== 'ok') {
      send({ type: 'failed', message: result === 'record-changed' ? RECORD_CHANGED_SINCE_ASKED : SAVE_ERRORS.error });
      return;
    }
    trackProductEvent('value_removed');
    try { await reread(); } finally { send({ type: 'saved' }); }
  };
  return <Ask.Provider value={row => send({ type: 'ask', row })}>
    {children}
    {state.kind !== 'idle' && <RemovalDialog state={state} send={send} confirm={confirm}/>}
  </Ask.Provider>;
}

function RemovalDialog({ state, send, confirm }: {
  state: Exclude<State, { kind: 'idle' }>; send: (event: Event) => void; confirm: () => void;
}) {
  const id = useId();
  const opener = state.kind === 'refused' ? state.opener : state.row.opener;
  const fallback = opener.closest('.md-page')?.querySelector<HTMLElement>('.md-page-title');
  const ref = useModalDialog(opener, { fallback });
  useLayoutEffect(() => {
    if (state.kind === 'refused') ref.current?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
  }, [ref, state.kind]);
  const keep = () => send({ type: 'keep' });
  return <dialog ref={ref} className="mh-sheet" aria-labelledby={id} aria-describedby={id + 'body'}
    data-clarity-mask="true" onCancel={e => { e.preventDefault(); keep(); }}>
    <div className="mh-settings-head"><h3 id={id}>{REMOVE_TITLE}</h3></div>
    <p id={id + 'body'} role={state.kind === 'refused' ? 'alert' : undefined}>
      {state.kind === 'refused' ? state.message : state.row.body}
    </p>
    <button type="button" className="md-back" data-initial-focus disabled={state.kind === 'removing'} onClick={keep}>{KEEP_VALUE}</button>
    {state.kind !== 'refused' && <button type="button" className="md-back" disabled={state.kind === 'removing'} onClick={confirm}>{REMOVE_VALUE}</button>}
  </dialog>;
}
