import { useCallback, useRef } from 'react';
import { labEgfrOf } from '@roadmap/health-core/plan';
import type { ApiLabValue, LatestMeasurementsResult } from '../lib/api-types';
import { getEraseIdentity, loadLabValues, loadLatestMeasurements } from '../lib/roadmap-data';
import { loadFromLocalStorage } from '../lib/storage';
import { writeMirror } from '../lib/chat-mirror';
import type { useRecordState } from './useRecordState';

type RecordSetters = Pick<ReturnType<typeof useRecordState>, 'setPreviousMeasurements' | 'setHistory' | 'setLabValueHistory'>;

/** The chat mirror (US-15 AC10): the record as read, for the storefront chat
 *  embed and the bubble, with the lab eGFR and the newest usable PSA, its
 *  `raisedBefore` worked out from the full record (US-06 AC21 item 6, lib/chat-mirror).
 *  `shown` is asked as the mirror is written, after the lab read (US-34 AC9, AC10). */
export async function mirrorRecord(result: LatestMeasurementsResult, shown?: ShownCopy, labs?: ApiLabValue[]): Promise<void> {
  const labRows = labs ?? await loadLabValues() ?? [];
  const copy = shown?.();
  if (copy === null) return;
  const { inputs, medications, screenings } = copy ?? result;
  writeMirror({ profile: inputs, latest: result.previousMeasurements, medications, screenings, labRows, history: result.history });
}

/** What a read writes beside its values, decided as it writes: undefined, the record read; the page's saved profile
 *  and the mirror's saved lists while a change is held (US-34 AC9, AC10); null, nothing (a read the page does not show). */
export type ShownCopy = () => Pick<LatestMeasurementsResult, 'inputs' | 'medications' | 'screenings'> | null | undefined;

/**
 * The page's reads of the record (US-21, US-34, US-15 AC10): the values the
 * plan shows, every vital and core blood test for both matrices, and the lab rows. Each
 * read replaces the screen's copy (hooks/useRecordState) and keeps the chat
 * mirror in step. Every save and correction ends in `reloadValues`, so
 * nothing reads a patched copy that could disagree with the record.
 */
export function useRecordReads({ setPreviousMeasurements, setHistory, setLabValueHistory }: RecordSetters) {
  // Generation counts: an older read that answers after a newer one is dropped. Two, since a
  // lab-only refresh supersedes only the labs; the matrices and the mirror still need the values read.
  const valueReads = useRef(0);
  const labReads = useRef(0);
  /** The lab rows (US-21). A failed read keeps the rows shown. */
  const refreshLabValues = useCallback(() => {
    const erase = getEraseIdentity();
    const read = ++labReads.current;
    return loadLabValues().then(rows => {
      if (rows && read === labReads.current && getEraseIdentity() === erase) {
        setLabValueHistory(rows);
        // A lab eGFR added by hand reaches the other chats too (US-07 AC7).
        const cached = loadFromLocalStorage();
        if (cached && JSON.stringify(cached.labEgfr) !== JSON.stringify(labEgfrOf(rows))) writeMirror({ labRows: rows });
      }
    }).catch(() => {});
  }, [setLabValueHistory]);

  /** Re-read every value the page shows. Hands back what it read. `shown`: see mirrorRecord. */
  const reloadValues = useCallback(async (shown?: ShownCopy) => {
    const erase = getEraseIdentity();
    const values = ++valueReads.current;
    const result = await loadLatestMeasurements();
    // Asked before each write: a read the page does not show, or stops showing (a newer read, an erase),
    // writes nothing from then on (H16).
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
