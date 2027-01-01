import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import { PREFILL_FIELDS } from '@roadmap/health-core/mappings';
import { birthRefusedMessage, inputRangeFault } from '@roadmap/health-core/validation';
import type { ProfileForm } from '../lib/remote-replay';
import { getBackendKind, getShownErase, saveChangedMeasurements } from '../lib/roadmap-data';
import { healthWritesAllowed } from '../lib/storage';
import { writeMirror } from '../lib/chat-mirror';
import { useDebouncedSave } from '../lib/useDebouncedSave';
import { useUnfinished } from '../lib/unfinished';

const PROFILE_FIELDS: ReadonlyArray<keyof HealthInputs> = [...PREFILL_FIELDS, 'unitSystem'];

function copyField<K extends keyof HealthInputs>(to: Partial<HealthInputs>, from: Partial<HealthInputs>, key: K): void {
  to[key] = from[key];
}

export interface ProfileSave {
  // False means the write failed. Individual fields can still be refused on success.
  flushProfile: (erase: string) => Promise<boolean>;
  // Flush on tab close. Cancel on erase.
  profileTimer: { flush: () => void; cancel: () => void };
  // Use the record as last read or saved.
  markSaved: (inputs: Partial<HealthInputs>) => void;
  savedProfile: () => Partial<HealthInputs>;
  profileForm: () => ProfileForm;
  birthRefused: string | null;
  clearBirthRefused: () => void;
}

export function useProfileSave(args: {
  inputs: Partial<HealthInputs>;
  inputsRef: MutableRefObject<Partial<HealthInputs>>;
  setInputs: Dispatch<SetStateAction<Partial<HealthInputs>>>;
  loaded: boolean;
  onSettled: () => void;
  writeRefused: (erase?: string) => void;
  units: { pending: () => UnitSystem | undefined; saved: (system: unknown) => void };
}): ProfileSave {
  const { inputs, inputsRef, setInputs, loaded, onSettled, writeRefused, units } = args;
  const saved = useRef<Partial<HealthInputs>>({});
  const [birthRefused, setBirthRefused] = useState<string | null>(null);

  async function flushProfile(erase: string): Promise<boolean> {
    if (getBackendKind() === 'local' && !healthWritesAllowed()) { units.saved(units.pending()); onSettled(); return true; }
    const current: Partial<HealthInputs> = {};
    const previous: Partial<HealthInputs> = {};
    // Write a local switch even if saved units match.
    // Otherwise a held remote change could overwrite the later choice.
    const switched = units.pending() !== undefined;
    for (const field of PROFILE_FIELDS) {
      if (inputs[field] !== undefined) copyField(current, inputs, field);
      if (saved.current[field] !== undefined && !(switched && field === 'unitSystem')) copyField(previous, saved.current, field);
    }

    const hasChanges = switched || PROFILE_FIELDS.some(f => inputs[f] !== saved.current[f]);
    if (!hasChanges) { onSettled(); return true; }

    const result = await saveChangedMeasurements(current, previous, erase);
    if (!result.ok) {
      writeRefused(erase);
      return false;
    }
    units.saved(inputs.unitSystem); // must run before onSettled so a held change sees the switch saved
    if (getBackendKind() === 'local' && !healthWritesAllowed()) return true;
    const refused = result.birthRefused;
    // Refused fields stay out of the saved profile and its chat copy.
    const kept = new Set(Object.keys(result.refused ?? {}) as Array<keyof HealthInputs>);
    if (refused) { kept.add('birthYear'); kept.add('birthMonth'); }
    for (const field of PROFILE_FIELDS) {
      if (!kept.has(field)) copyField(saved.current, inputs, field);
    }
    if (refused) {
      // Restore the birth pair only if it hasn't been typed over since.
      const record = saved.current;
      setInputs(prev => (prev.birthYear === inputs.birthYear && prev.birthMonth === inputs.birthMonth
        ? { ...prev, birthYear: record.birthYear, birthMonth: record.birthMonth }
        : prev));
      setBirthRefused(birthRefusedMessage(refused.birthYear, refused.birthMonth));
    }
    writeMirror({ profile: { ...saved.current } }, erase);
    // A remote re-read must wait for any edit made during this save.
    if (!PROFILE_FIELDS.some(f => inputsRef.current[f] !== inputs[f])) onSettled();
    return true;
  }

  // Weight and PSA leave `inputs` once saved, so a value still there is not in the record.
  useUnfinished(() => [...PROFILE_FIELDS, ...(Object.keys(inputs) as Array<keyof HealthInputs>)]
    .some(f => f !== 'unitSystem' && inputs[f] !== saved.current[f]));
  const profileTimer = useDebouncedSave(500);
  useEffect(() => {
    // End any pending unit switch before load so it never drops the record's units or holds a remote change.
    if (!loaded) { units.saved(units.pending()); return; }
    const erase = getShownErase(); // capture at edit time, not when the timer fires
    profileTimer.schedule(() => { void flushProfile(erase); });
    return () => profileTimer.cancel();
  }, [inputs, loaded, profileTimer, units]);

  // A save waiting for a form nobody edited would compare it with the new record and write
  // the old values back. Drop it. An edit keeps its save, so it is saved or refused aloud.
  const markSaved = useCallback((record: Partial<HealthInputs>) => {
    const form = inputsRef.current;
    if (units.pending() === undefined && PROFILE_FIELDS.every(f => form[f] === saved.current[f])) profileTimer.cancel();
    saved.current = { ...record };
  }, [inputsRef, profileTimer, units]);
  const savedProfile = useCallback(() => ({ ...saved.current }), []);
  const profileForm = useCallback((): ProfileForm => {
    const form = inputsRef.current;
    // Out-of-range values survive a re-read with their errors.
    return PREFILL_FIELDS.every(f => form[f] === saved.current[f] || inputRangeFault(f, form[f])) ? 'free' : 'typing';
  }, [inputsRef]);
  const clearBirthRefused = useCallback(() => setBirthRefused(null), []);

  return { flushProfile, profileTimer, markSaved, savedProfile, profileForm, birthRefused, clearBirthRefused };
}
