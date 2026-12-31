import { useCallback, useRef } from 'react';
import { highPotassiumOf, labEgfrOf } from '@roadmap/health-core/plan';
import type { ApiLabValue, LatestMeasurementsResult } from '../lib/api-types';
import { getEraseIdentity, loadLabValues, loadLatestMeasurements } from '../lib/roadmap-data';
import { tabMirror } from '../lib/storage';
import { writeMirror } from '../lib/chat-mirror';
import type { useRecordState } from './useRecordState';

type RecordSetters = Pick<ReturnType<typeof useRecordState>, 'setPreviousMeasurements' | 'setHistory' | 'setLabValueHistory'>;

// Check `shown` after the lab read, just before writing the mirror.
export async function mirrorRecord(result: LatestMeasurementsResult, shown?: ShownCopy, labs?: ApiLabValue[]): Promise<void> {
  const labRows = labs ?? await loadLabValues() ?? [];
  const copy = shown?.();
  if (copy === null) return;
  const { inputs, medications, screenings } = copy ?? result;
  writeMirror({ profile: inputs, latest: result.previousMeasurements, medications, screenings, labRows, history: result.history });
}

// Undefined uses the record read. Null skips the write.
// While a change is held, use the saved profile and lists.
export type ShownCopy = () => Pick<LatestMeasurementsResult, 'inputs' | 'medications' | 'screenings'> | null | undefined;

// Every save and correction ends in `reloadValues` so a patched copy cannot disagree with the record.
export function useRecordReads({ setPreviousMeasurements, setHistory, setLabValueHistory }: RecordSetters) {
  // A lab-only refresh supersedes only the labs. The matrices and mirror still need the values read.
  const valueReads = useRef(0);
  const labReads = useRef(0);
  // A failed read keeps the rows shown.
  const refreshLabValues = useCallback(() => {
    const erase = getEraseIdentity();
    const read = ++labReads.current;
    return loadLabValues().then(rows => {
      if (rows && read === labReads.current && getEraseIdentity() === erase) {
        setLabValueHistory(rows);
        const cached = tabMirror(erase);
        if (cached && (JSON.stringify(cached.labEgfr) !== JSON.stringify(labEgfrOf(rows)) || cached.highPotassium !== highPotassiumOf(rows).highPotassium)) writeMirror({ labRows: rows });
      }
    }).catch(() => {});
  }, [setLabValueHistory]);

  const reloadValues = useCallback(async (shown?: ShownCopy) => {
    const erase = getEraseIdentity();
    const values = ++valueReads.current;
    const result = await loadLatestMeasurements();
    // Check before each write. A newer read or an erase must stop all further writes from this read.
    const copy = () => values !== valueReads.current || getEraseIdentity() !== erase ? null : shown?.();
    if (copy() === null) return result;
    if (result) setPreviousMeasurements(result.previousMeasurements);
    const read = ++labReads.current;
    const rows = await loadLabValues();
    if (copy() === null) return result;
    setHistory(result?.history ?? []);
    const current = read === labReads.current;
    if (current && rows) setLabValueHistory(rows);
    if (result) await mirrorRecord(result, copy, current ? rows ?? [] : undefined);
    return result;
  }, [setHistory, setLabValueHistory, setPreviousMeasurements]);

  return { reloadValues, refreshLabValues };
}
