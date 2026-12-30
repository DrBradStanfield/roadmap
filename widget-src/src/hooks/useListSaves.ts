import { ESCALATION_KEY_OF } from '@roadmap/health-core/upsert-schemas';
import { AGREED_NOT_HAVING, SCREENING_RULES, chainKeys, followupStarted, followupStatusKey } from '@roadmap/health-core/screening-rules';
import { notHavingOffered } from '@roadmap/health-core/input-form';
import type { ApiScreening } from '@roadmap/health-core/mappings';
import { useCallback, useEffect, useRef } from 'react';
import { saveMedicine, saveMedication, saveScreening, saveSupplement, deleteSupplementApi, getShownErase, loadLatestMeasurementsSync } from '../lib/roadmap-data';
import { writeMirror } from '../lib/chat-mirror';
import { RECORD_CHANGED } from '../lib/erase-copy';
import * as listSaves from '../lib/list-saves';
import type { ListSaves } from '../lib/list-saves';
import { useUnfinished } from '../lib/unfinished';
import type { useRecordState } from './useRecordState';

type RecordPatches = Pick<ReturnType<typeof useRecordState>, 'screenings' | 'patchMedication' | 'patchScreening' | 'patchSupplement' | 'stopSupplement'>;

const valueOf = (rows: readonly ApiScreening[] | undefined, key: string) => rows?.find(s => s.screeningKey === key)?.value ?? '';
// The test an agreed answer is about, the key that holds the answer, and the rest of the follow-up.
function agreedAbout(key: string): { test: string[]; date: string; status: string; rest: string[] } | undefined {
  for (const r of SCREENING_RULES) {
    if (!r.result || !r.dateKey) continue;
    const about = { test: [r.choice.key, r.dateKey, r.result.key], date: r.dateKey, status: followupStatusKey(r), rest: chainKeys(r).slice(2) };
    if (key === about.status || about.test.includes(key)) return about;
  }
  return undefined;
}

/** Mirror the store's lists, never the form's: a failed save or a re-read during
 *  debounce would leave the chat copy out of sync with the record. */
function mirrorSavedLists() {
  const result = loadLatestMeasurementsSync();
  if (result) writeMirror({ medications: result.medications, screenings: result.screenings, latest: result.previousMeasurements, history: result.history });
  return result?.medications;
}
export function useListSaves(record: RecordPatches, writeRefused: (erase?: string) => void) {
  const { patchMedication, patchScreening, patchSupplement, stopSupplement } = record;
  const shown = useRef(record.screenings);
  shown.current = record.screenings;
  const medSaves = useRef<ListSaves>(new Map());
  const screeningSaves = useRef<ListSaves>(new Map());
  const supplementSaves = useRef<ListSaves>(new Map());
  const all = () => [medSaves.current, screeningSaves.current, supplementSaves.current];
  useUnfinished(() => all().some(waiting => waiting.size > 0));

  const afterListSave = useCallback((saved: boolean, erase: string) => {
    if (!saved) writeRefused(erase);
    return mirrorSavedLists();
  }, [writeRefused]);
  // Drop pending edits on erase. Flush before leaving or replacing the lists on a re-read.
  // Only flush edits whose erase stamp is still shown.
  const dropListSaves = useCallback(() => listSaves.dropListSaves(all()), []);
  const flushListSaves = useCallback(() => listSaves.flushShown(all()), []);
  // Unmounting drops what waits: a save after the page is gone would be stale.
  useEffect(() => () => listSaves.dropListSaves(all()), []);
  const medicationWaiting = useCallback((key: string) => medSaves.current.has(key), []);

  const handleMedicationChange = useCallback((
    medicationKey: string,
    drugName: string,
    doseValue: number | null,
    doseUnit: string | null,
    answer?: Parameters<typeof saveMedicine>[0],
  ) => {
    patchMedication(medicationKey, old => ({
      id: old?.id ?? '',
      medicationKey,
      drugName,
      doseValue,
      doseUnit,
      updatedAt: new Date().toISOString(),
    }));
    listSaves.debounceSave(medSaves.current, medicationKey, erase => {
      if (!answer) {
        void saveMedication(medicationKey, drugName, doseValue, doseUnit, erase).then(saved => afterListSave(saved, erase));
        return;
      }
      void saveMedicine(answer, erase).then(saved => {
        const held = afterListSave(saved, erase);
        // Reflect any reset made by the record writer without overwriting a waiting chat edit.
        const key = answer.medicationKey;
        if (saved && (key === 'statin' || key === 'glp1')) {
          const hidden = ESCALATION_KEY_OF[key];
          const row = held?.find(m => m.medicationKey === hidden);
          if (row && !medSaves.current.has(hidden)) patchMedication(hidden, () => row);
        }
      });
    });
  }, [afterListSave, patchMedication]);

  const handleMedicineSave = useCallback((answer: Parameters<typeof saveMedicine>[0]) => {
    handleMedicationChange(answer.medicationKey, answer.drugName, answer.doseValue, answer.doseUnit, answer);
  }, [handleMedicationChange]);

  // Optional erase stamp from a caller that started before now, such as an upload.
  // Returns false when the answer was not taken, so the caller drops the clears that go with it.
  const handleScreeningChange = useCallback((screeningKey: string, value: string, erase?: string): boolean => {
    const show = (key: string, next: string) => patchScreening(key, old => ({
      id: old?.id ?? '',
      screeningKey: key,
      value: next,
      updatedAt: new Date().toISOString(),
    }));
    const about = agreedAbout(screeningKey);
    const agreeing = about?.status === screeningKey && value === AGREED_NOT_HAVING;
    // The answer counts only when written after its test, so save what waits first. If the record then holds
    // another test than the page shows, or a completed follow-up, a sync brought it: show that, say so, and save nothing.
    if (about && agreeing) {
      listSaves.flushShown([screeningSaves.current]);
      const held = loadLatestMeasurementsSync()?.screenings;
      if (!notHavingOffered(valueOf(held, about.date), valueOf(held, about.status)) || about.test.some(key => valueOf(held, key) !== valueOf(shown.current, key))) {
        for (const key of [...about.test, about.status, ...about.rest]) show(key, valueOf(held, key));
        window.alert(RECORD_CHANGED);
        return false;
      }
      // The page clears the month it shows. A month it does not show yet goes too.
      for (const key of about.rest) if (valueOf(held, key) && !valueOf(shown.current, key)) handleScreeningChange(key, '', erase);
    }
    // Save at once a change to the test, a follow-up booked or done, or around an agreed answer. The record decides whether the follow-up still counts, and the page then shows
    // what the record holds of it, except an answer that still waits to save.
    const settles = about && (agreeing || about.test.includes(screeningKey) || (about.status === screeningKey && followupStarted(value)) || valueOf(shown.current, about.status) === AGREED_NOT_HAVING) ? [about.status, ...about.rest] : [];
    show(screeningKey, value);
    listSaves.debounceSave(screeningSaves.current, screeningKey, (stamp) => void saveScreening(screeningKey, value, stamp).then(saved => {
      afterListSave(saved, stamp);
      const held = loadLatestMeasurementsSync()?.screenings;
      for (const key of settles) if (!screeningSaves.current.has(key)) show(key, valueOf(held, key));
    }), erase);
    if (settles.length) listSaves.flushShown([screeningSaves.current]);
    return true;
  }, [afterListSave, patchScreening]);

  const handleSupplementChange = useCallback((
    supplementKey: string,
    supplementName: string,
    doseValue: number | null,
    doseUnit: string | null,
    status: string = 'active',
    startedAt?: string,
  ) => {
    patchSupplement(supplementKey, old => ({
      id: old?.id ?? '',
      supplementKey,
      supplementName,
      doseValue,
      doseUnit,
      status,
      startedAt: startedAt ?? old?.startedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }));
    listSaves.debounceSave(supplementSaves.current, supplementKey,
      (erase) => void saveSupplement(supplementKey, supplementName, doseValue, doseUnit, status, startedAt, erase).then(saved => { if (!saved) writeRefused(erase); }));
  }, [writeRefused, patchSupplement]);

  const handleSupplementDelete = useCallback((supplementKey: string) => {
    // A dose save still waiting would land after the stop and restart the row.
    listSaves.cancelListSave(supplementSaves.current, supplementKey);
    stopSupplement(supplementKey);
    void deleteSupplementApi(supplementKey, getShownErase()).then(saved => { if (!saved) writeRefused(); });
  }, [writeRefused, stopSupplement]);

  return {
    handleMedicineSave, handleMedicationChange, handleScreeningChange, handleSupplementChange, handleSupplementDelete,
    flushListSaves, dropListSaves, medicationWaiting,
  };
}
