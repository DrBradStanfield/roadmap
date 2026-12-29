import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { askedUnder, deleteUserData, getBackendKind, getEraseIdentity, getShownErase, markEraseShown } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';
import { recordFailure, writesStopped, type OpTag } from '../lib/error-diagnostics';
import { eraseOutcomeWords } from '@roadmap/health-core/erase-outcome';
import { confirmErase } from '../lib/confirm-erase';
import { ERASE_FAILED, WRITE_REFUSED, eraseDone } from '../lib/erase-copy';
import { createEraseStore, refusal, type EraseStore } from '../lib/erase-machine';
import { unreachable, type EraseState } from '@roadmap/health-core/erase-machine';
import { generateInstanceId, postSync } from '../lib/chat-sync';
import { tellChats } from './chatStore';

export interface EraseDoorProps {
  clearDrafts: () => void;
  /** Forget the old record on the device and on screen. */
  forget: () => void;
  // Re-read the whole record after a refusal. 'left' means the screen has moved on.
  reread: (reason: 'refused' | 'left') => void;
  /** Show another writer's erase for the machine's read id. */
  shows: (id: number) => void;
  /** Spend the answer mark when the machine requests a refusal read of the shown record. */
  spend: () => void;
}

export interface Erase {
  // Dispatch the first read and every re-read to the same store for this page.
  store: EraseStore;
  // Key the upload modal by this erase so an old review cannot survive it.
  shownErase: string;
  // Saves wait until the first read is shown.
  loaded: boolean;
  // Keep Delete all my data available in Settings even if the first read fails.
  firstReadFailed: boolean;
  erasing: boolean;
  // While the screen is behind an erase, never make or answer a chat banner on old values.
  eraseUnshown: () => boolean;
  // Another writer's erase could not be read after the first read was shown.
  // Never hide the record for a failed first read alone.
  recordHidden: boolean;
  // Pass the erase the save was asked under. Alert and re-read once per erase.
  writeRefused: (erase?: string) => void;
  /** 'retained' means the local erase stands while its upload is still due. */
  eraseAll: () => Promise<'saved' | 'retained' | 'unchanged'>;
}

export function useErase(props: EraseDoorProps): Erase {
  // Latest committed props, never ones from an unfinished render.
  const doors = useRef(props);
  useLayoutEffect(() => { doors.current = props; });
  const [store] = useState(() => createEraseStore(getShownErase(), {
    clearDrafts: () => doors.current.clearDrafts(),
    forget: () => doors.current.forget(),
    read: id => doors.current.shows(id),
    rereadRefused: () => doors.current.reread('refused'),
    // Only the store counts another writer's erase. The relay counts other changes.
    countRemoteChange: () => trackProductEvent('remote_change_applied', { backend: getBackendKind() }),
    alertRefused: () => window.alert(WRITE_REFUSED),
    sayOutcome: message => window.alert(message),
  }));
  // React 18.2 can commit useSyncExternalStore ahead of same-turn state.
  // A save from the old record could then land under the new erase mark.
  const [state, setState] = useState<EraseState>(store.getSnapshot);
  useLayoutEffect(() => {
    const unsubscribe = store.subscribe(() => setState(store.getSnapshot()));
    setState(store.getSnapshot());
    return unsubscribe;
  }, [store]);
  // Move the erase mark only after commit so saves from the old screen are refused.
  // Children's layout effects run before this one, so none may write.
  useLayoutEffect(() => {
    // Storefront chats have no record store. Broadcast only when the shown erase changes.
    if (state.shown !== getShownErase()) {
      postSync({ instanceId: generateInstanceId(), type: 'draft-erased', payload: { erase: state.shown }, ts: Date.now() });
    }
    markEraseShown(state.shown);
    tellChats({ type: 'erase-shown', erase: state.shown, by: state.shownBy });
    store.dispatch({ type: 'committed', identity: state.shown });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per erase shown; `shownBy` is read as it stands then
  }, [state.shown, store]);

  const eraseUnshown = useCallback(() => getEraseIdentity() !== getShownErase(), []);

  const writeRefused = useCallback((erase?: string) => {
    // A refusal for a record the screen has left must not spend the shown record's answer mark.
    const spends = erase === undefined || erase === store.getSnapshot().shown;
    const { news, reads } = refusal(store, erase ?? askedUnder());
    // Alert before reading. Never read twice or spend again on a repeat.
    if (reads) { if (news && spends) doors.current.spend(); return; }
    if (news) doors.current.reread(spends ? 'refused' : 'left');
  }, [store]);

  const eraseAll = useCallback<Erase['eraseAll']>(async () => {
    if (store.getSnapshot().phase === 'erasing') return 'unchanged';
    const before = getEraseIdentity();
    const answer = confirmErase();
    if (!(typeof answer === 'boolean' ? answer : await answer)) return 'unchanged';
    if (getEraseIdentity() !== before || store.getSnapshot().phase === 'erasing') return 'unchanged';
    store.dispatch({ type: 'own-start' });
    // Catch so the erase still ends, or the lock sticks. Log-off refusals are not failures.
    const result: Awaited<ReturnType<typeof deleteUserData>> = await deleteUserData().catch((error: unknown) => {
      if (!writesStopped(error)) Sentry.captureException(recordFailure(error, 'Erase failed'), { tags: { area: 'erase', op: 'delete-all' satisfies OpTag } });
      return { success: false, chat: null };
    });
    // Read the identity in the same turn as dispatch. A failed write can leave the erased copy to retry.
    // If the browser cannot hold it, the store restores the old copy even after the chat step.
    const now = getEraseIdentity();
    const message = result.success
      // If the chat step is ever missing, never say chat history is deleted.
      ? eraseDone(result.chat ?? 'unreached', result.warning)
      : eraseOutcomeWords(!result.error && result.chat
        ? { record: 'not-saved', chat: result.chat }
        : { record: 'failed', reason: result.error || ERASE_FAILED, chat: result.chat });
    const moved = now !== before;
    store.dispatch(moved ? { type: 'own-end', identity: now, message } : { type: 'own-failed', message });
    return result.success ? 'saved' : moved ? 'retained' : 'unchanged';
  }, [store]);

  return { store, shownErase: state.shown, loaded: state.read === 'shown', firstReadFailed: state.read === 'failed', erasing: state.phase === 'erasing', eraseUnshown,
    recordHidden: unreachable(state), writeRefused, eraseAll };
}
