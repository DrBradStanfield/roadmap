import { useCallback, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { HealthInputs } from '@roadmap/health-core/types';
import { LONGITUDINAL_FIELDS } from '@roadmap/health-core/mappings';
import { inputRangeFault } from '@roadmap/health-core/validation';
import { eraseLater } from '@roadmap/health-core/erase-identity';
import { VITALS_INPUT_FIELDS } from '@roadmap/health-core/chat-edits';
import type { LatestMeasurementsResult } from '../lib/api-types';
import { getBackendKind, getEraseIdentity } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';
import type { OpTag } from '../lib/error-diagnostics';
import { tabMirror } from '../lib/storage';
import { createRemoteChangeRelay, type ProfileForm } from '../lib/remote-replay';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';
import type { RemoteChange } from '@roadmap/health-core/record-host';
import type { useRecordState } from './useRecordState';
import type { ShownCopy } from './useRecordReads';
import type { useUnits } from './useUnits';
import type { EraseStore } from '../lib/erase-machine';

export type ReadReason = 'upload' | 'remote' | 'refused' | 'left' | 'own-save'; // left: a refused save of a record no longer shown

// `arrive` may hold a change. `reread` ends a hold once loaded.
// `spends` clears the answer mark as spent.
type ReadPolicy = { read: 'record'; relay: 'arrive' | 'reread'; spends: boolean } | { read: 'values' };

// Only a whole record read can end a hold. Before the first read is shown,
// a remote change must wait or the first read would overwrite it.
export const READ_POLICY: Record<ReadReason, ReadPolicy> = {
  upload: { read: 'record', relay: 'reread', spends: false },
  remote: { read: 'record', relay: 'arrive', spends: false },
  refused: { read: 'record', relay: 'reread', spends: true },
  left: { read: 'record', relay: 'reread', spends: false },
  'own-save': { read: 'values' },
};

// A refused save can start a re-read that starts another save.
interface Later {
  markSaved: (inputs: Partial<HealthInputs>) => void;
  flushPendingSave: () => void;
  flushListSaves: () => void;
  profileForm: () => ProfileForm;
  clearAnswered: (spend?: boolean) => void;
  savedProfile: () => Partial<HealthInputs>;
}

// Chat waist or pressure waiting for the form to open.
const WAITING: readonly string[] = VITALS_INPUT_FIELDS.filter(field => field !== 'weightKg');
// Tag read failures for the strict scrubber. Their text can quote the record.
const reportReadFailure = (error: unknown) => { Sentry.captureException(error, { tags: { area: 'cloud-sync', op: 'load' satisfies OpTag } }); };

export function useRecordApply(args: {
  setInputs: Dispatch<SetStateAction<Partial<HealthInputs>>>;
  reloadValues: (shown?: ShownCopy) => Promise<LatestMeasurementsResult | null>;
  applyLists: ReturnType<typeof useRecordState>['applyLists'];
  units: ReturnType<typeof useUnits>['record'];
  erase: Pick<EraseStore, 'getSnapshot' | 'dispatch'>;
  later: () => Later;
}) {
  // Use only committed arguments, never ones from an unfinished render.
  const latest = useRef(args);
  useLayoutEffect(() => { latest.current = args; });

  const showRecord = useCallback((result: LatestMeasurementsResult, form: (shown: Partial<HealthInputs>) => Partial<HealthInputs> = () => result.inputs, units = latest.current.units.shown) => {
    const { setInputs, applyLists, later } = latest.current;
    units(result.inputs.unitSystem);
    setInputs(form);
    later().markSaved(result.inputs);
    applyLists(result);
  }, []);

  const apply = useCallback(async () => {
    const { reloadValues, erase: machine, units, later } = latest.current;
    // Flush waiting field and list saves or the re-read would lose them.
    later().flushPendingSave();
    later().flushListSaves();
    const erase = getEraseIdentity(); // read with the record, in one turn
    const result = await reloadValues();
    // If the erase changed during the read, show neither the record nor its erase.
    if (getEraseIdentity() !== erase || !result) return 'dropped';
    // A first-time field carried through a re-read could overwrite another writer's value.
    // An erase from another device must clear this device's drafts.
    const box = document.activeElement?.closest<HTMLElement>('[data-field]');
    const typing = LONGITUDINAL_FIELDS.find(field => field === box?.dataset.field);
    const sameRecord = erase === machine.getSnapshot().shown;
    // A re-read would undo an unsaved unit switch.
    const switched = units.pending();
    // Keep the read from `settled` to here free of async waits.
    // A valid value typed during one would be replaced below.
    showRecord(result, prev => {
      if (!sameRecord) return result.inputs;
      const next: Partial<HealthInputs> = typing && prev[typing] !== undefined
        ? { ...result.inputs, [typing]: prev[typing] }
        : { ...result.inputs };
      if (switched) next.unitSystem = switched;
      for (const [field, value] of Object.entries(prev)) {
        if (inputRangeFault(field, value) || WAITING.includes(field)) (next as Record<string, unknown>)[field] = value;
      }
      return next;
    }, sameRecord ? units.offered : units.shown); // another erase's units show at once, never held
    // A chat banner left standing could write pre-erase values into the erased record.
    machine.dispatch({ type: 'read', identity: erase });
    return 'shown';
  }, [showRecord]);

  const [relay] = useState(() => createRemoteChangeRelay((remote: boolean, counts = remote) => {
    if (remote) latest.current.later().clearAnswered(); // Another writer's change is no answer given here.
    if (counts) trackProductEvent('remote_change_applied', { backend: getBackendKind() });
    const read = apply();
    // The relay drops the promise for remote changes, so handle failures here.
    if (remote) read.catch(reportReadFailure);
    return read;
  }));

  const form = useCallback((): ProfileForm => (latest.current.units.pending() ? 'typing' : latest.current.later().profileForm()), []);
  const signal = useCallback((reason: ReadReason): Promise<void> | void => {
    const { later } = latest.current;
    const policy = READ_POLICY[reason];
    // Never mirror an earlier erase. While a change is held, keep the saved profile
    // and saved lists, never a list edit still waiting on its save.
    if (policy.read === 'values') {
      const erase = getEraseIdentity(); // read with the record, in one turn
      return latest.current.reloadValues(() => {
        const shown = latest.current.erase.getSnapshot().shown;
        if (getEraseIdentity() !== erase) return null;
        if (erase !== shown) return eraseLater(erase, shown) ? undefined : null;
        if (!relay.holding()) return undefined;
        const kept = tabMirror(erase);
        return { inputs: later().savedProfile(), medications: kept?.medications ?? [], screenings: kept?.screenings ?? [] };
      }).then(() => {});
    }
    // Hold remote changes until the next profile save settles, landed or refused.
    // Replacing the form mid-edit would lose keystrokes.
    if (policy.relay === 'arrive') return relay.arrived(form());
    if (policy.spends) later().clearAnswered(true); // A refusal spends a waiting landing.
    return relay.reread().then(() => {});
  }, [relay, form]);

  const ownSave = useCallback(async () => { await signal('own-save'); }, [signal]);

  // Only the latest read can fail the heard erase.
  const shows = useCallback(async (id: number) => {
    const { later, erase } = latest.current;
    try {
      later().clearAnswered();
      if (await relay.shows() === 'shown') return;
    } catch (error) {
      reportReadFailure(error);
    }
    erase.dispatch({ type: 'read-failed', id });
  }, [relay]);

  // Call after queuing the form in the same turn so saves never commit before it.
  // Dispatch to the erase machine first so a waiting change is read only once.
  const firstReadShown = useCallback(() => { latest.current.erase.dispatch({ type: 'loaded', shown: true }); relay.loaded(); }, [relay]);
  // Release a waiting change even on failure or it would never apply.
  const firstReadFailed = useCallback((error: unknown) => { reportReadFailure(error); latest.current.erase.dispatch({ type: 'loaded', shown: false }); relay.loaded(); }, [relay]);

  useLayoutEffect(() => {
    const onRemoteChange = (event: Event) => {
      const erase = (event as CustomEvent<RemoteChange | undefined>).detail?.erase;
      const machine = latest.current.erase;
      if (!erase) void signal('remote');
      // The snapshot leads the store mark until commit. Use it to avoid counting an erase twice.
      else if (erase !== machine.getSnapshot().shown) machine.dispatch({ type: 'arrived', identity: erase });
      else relay.arrived(form(), false); // A late echo counts nothing.
    };
    window.addEventListener(REMOTE_CHANGED_EVENT, onRemoteChange);
    return () => window.removeEventListener(REMOTE_CHANGED_EVENT, onRemoteChange);
  }, [signal, relay, form]);

  return { showRecord, signal, ownSave, shows, settled: relay.settled, firstReadShown, firstReadFailed };
}
