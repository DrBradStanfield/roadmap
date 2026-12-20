import { ESCALATION_KEY_OF } from '@roadmap/health-core/upsert-schemas';
import { useCallback, useEffect, useRef } from 'react';
import { saveMedicine, saveMedication, saveScreening, saveSupplement, deleteSupplementApi, getShownErase, loadLatestMeasurementsSync } from '../lib/roadmap-data';
import { writeMirror } from '../lib/chat-mirror';
import * as listSaves from '../lib/list-saves';
import type { ListSaves } from '../lib/list-saves';
import type { useRecordState } from './useRecordState';

type RecordPatches = Pick<ReturnType<typeof useRecordState>, 'patchMedication' | 'patchScreening' | 'patchSupplement' | 'stopSupplement'>;

/**
 * The medication, screening and supplement saves (US-06 AC13, US-16 AC2a).
 *
 * Each row (one medication, screening or supplement key) is in one of two
 * states:
 * - idle: nothing waits;
 * - waiting: a change is on its 300 ms timer, carrying the erase the page
 *   showed when the change was made. A newer change to the same row restarts
 *   it.
 * A change is shown at once (the record copy is patched ahead of its save).
 * A waiting save then fires on its timer, or now when the page goes away or
 * a whole re-read is about to replace the lists (`flushListSaves`, only while
 * its erase is still shown), or is dropped unsaved: by an erase (`dropListSaves`),
 * by the page unmounting, or by the supplement's own stop.
 *
 * After every medication or screening save, refused or not, the chat copy
 * takes the lists the store holds (US-15 AC10); a refusal is also reported
 * (`writeRefused`). A supplement's save or stop that the store refuses is
 * reported; the chat copy holds no supplements.
 */

/** The lists the store holds, for the chat copy (US-15 AC10). Never the
 *  form's: a failed save would leave a row the record lacks, and a re-read
 *  inside the debounce would put the old list back with nothing to undo it.
 *  The PSA flag is worked out again from them (US-34 AC11). */
function mirrorSavedLists() {
  const result = loadLatestMeasurementsSync();
  if (result) writeMirror({ medications: result.medications, screenings: result.screenings, latest: result.previousMeasurements, history: result.history });
  return result?.medications;
}
export function useListSaves(record: RecordPatches, writeRefused: (erase?: string) => void) {
  const { patchMedication, patchScreening, patchSupplement, stopSupplement } = record;
  const medSaves = useRef<ListSaves>(new Map());
  const screeningSaves = useRef<ListSaves>(new Map());
  const supplementSaves = useRef<ListSaves>(new Map());
  const all = () => [medSaves.current, screeningSaves.current, supplementSaves.current];

  const afterListSave = useCallback((saved: boolean, erase: string) => {
    if (!saved) writeRefused(erase);
    return mirrorSavedLists();
  }, [writeRefused]);
  const dropListSaves = useCallback(() => listSaves.dropListSaves(all()), []);
  const flushListSaves = useCallback(() => listSaves.flushShown(all()), []);
  // Unmounting drops what waits: a save after the page is gone would be stale.
  useEffect(() => () => listSaves.dropListSaves(all()), []);
  /** A medication's save still waits (the chat's Undo reads it, US-16). */
  const medicationWaiting = useCallback((key: string) => medSaves.current.has(key), []);

  const handleMedicationChange = useCallback((
    medicationKey: string,
    drugName: string,
    doseValue: number | null,
    doseUnit: string | null,
    answer?: Parameters<typeof saveMedicine>[0],
  ) => {
    // Shown at once, ahead of the save.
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

  // `erase`: a caller that asked before now, such as an upload (US-16 AC2a).
  const handleScreeningChange = useCallback((screeningKey: string, value: string, erase?: string) => {
    patchScreening(screeningKey, old => ({
      id: old?.id ?? '',
      screeningKey,
      value,
      updatedAt: new Date().toISOString(),
    }));
    listSaves.debounceSave(screeningSaves.current, screeningKey,
      (stamp) => void saveScreening(screeningKey, value, stamp).then(saved => afterListSave(saved, stamp)), erase);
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
