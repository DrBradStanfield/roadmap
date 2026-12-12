import { useEffect, useMemo, useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { LatestMeasurementsResult } from '../lib/api-types';
import type { MoveTestApi } from '../components/MoveTestPanel';
import { NO_RECORD, writeMirror } from '../lib/chat-mirror';
import {
  loadLatestMeasurements,
  hasSavedRecord,
  getEraseIdentity,
  clearOffFileAfterErase,
  moveBloodTest,
  previewMove,
} from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { onPageHide } from '../lib/page-hide';
import type { CorrectFn } from '../lib/matrix-save';
import { leftOnClose } from '../components/LongitudinalField';
import { mirrorRecord } from './useRecordReads';
import type { useRecordState } from './useRecordState';
import type { useRecordApply } from './useRecordApply';
import type { useErase } from './useErase';
import type { useProfileSave } from './useProfileSave';
import type { useListSaves } from './useListSaves';
import type { useLongitudinalSave } from './useLongitudinalSave';
import type { useUnits } from './useUnits';
import { countedCorrection } from './useLongitudinalSave';

// HealthTool's own record steps: the first read, the edits that re-read, the page-hide stage and the forget on erase.
type RecordState = ReturnType<typeof useRecordState>;
type RecordApply = ReturnType<typeof useRecordApply>;
type ProfileSave = ReturnType<typeof useProfileSave>;
type ListSaves = ReturnType<typeof useListSaves>;
type LongitudinalSave = ReturnType<typeof useLongitudinalSave>;

export function useFirstRead({ mountRead, eraseStore, showRecord, setPreviousMeasurements, setHistory, labValueHistory, firstReadShown, firstReadFailed }: {
  mountRead: MutableRefObject<{ erase: string; result: LatestMeasurementsResult | null } | null | undefined>;
  eraseStore: ReturnType<typeof useErase>['store'];
  showRecord: RecordApply['showRecord'];
  setPreviousMeasurements: RecordState['setPreviousMeasurements'];
  setHistory: RecordState['setHistory'];
  labValueHistory: RecordState['labValueHistory'];
  firstReadShown: RecordApply['firstReadShown'];
  firstReadFailed: RecordApply['firstReadFailed'];
}) {
  // The RoadmapStore is authoritative. Never replay the retired v1 cache into it.
  useEffect(() => {
    async function loadData() {
      // The mount's read, or a fresh one: the erase is read with the record. A read taken under an
      // erase that has since moved shows nothing; that erase's arrival brings its own read at loaded.
      const first = mountRead.current;
      mountRead.current = null;
      const { erase, result } = first ?? { erase: getEraseIdentity(), result: await loadLatestMeasurements() };
      if (getEraseIdentity() !== erase) return firstReadShown();
      eraseStore.dispatch({ type: 'read', identity: erase });
      if (hasSavedRecord(result)) {
        showRecord(result);
        if (!first) {
          setPreviousMeasurements(result.previousMeasurements);
          setHistory(result.history);
        }
        // Keep the legacy mirror available to the separate storefront chat embed.
        await mirrorRecord(result, () => getEraseIdentity() === erase ? undefined : null, first ? labValueHistory : undefined);
      } else {
        // Nothing on record: a new visitor, or another device erased it. The
        // bubble and the embed must not keep sending the old copy (US-11).
        writeMirror(NO_RECORD);
      }
      firstReadShown(); // the saves open (the erase machine's `read`, ledger H37)
    }

    void loadData().catch(firstReadFailed);
  }, [eraseStore, firstReadShown, firstReadFailed]);
}

export function useRecordEdits(ownSave: RecordApply['ownSave']) {
  // The saved-value editor's correction, core or lab (US-04, US-21 AC5),
  // then the page re-reads the record.
  const handleCorrectValue = useCallback<CorrectFn>(async (id, newValue, erase) => {
    const status = await countedCorrection(id, newValue, erase);
    if (status === 'ok') await ownSave();
    return status;
  }, [ownSave]);

  // A saved blood test moved to the day it was drawn (US-04 AC5), counted by
  // name only; the page re-reads the record as after a correction.
  const moveTest = useMemo<MoveTestApi>(() => ({
    preview: previewMove,
    move: async (from, to, expectedIds, keep, erase) => {
      const outcome = await moveBloodTest(from, to, expectedIds, keep, erase);
      if (outcome.status === 'ok') {
        trackProductEvent('blood_test_moved');
        await ownSave();
      }
      return outcome;
    },
  }), [ownSave]);
  return { handleCorrectValue, moveTest };
}

export function usePageHideStage({ stagePendingSave, profileTimer, flushListSaves }: {
  stagePendingSave: LongitudinalSave['stagePendingSave'];
  profileTimer: ProfileSave['profileTimer'];
  flushListSaves: ListSaves['flushListSaves'];
}) {
  // The page's stage on the one hide path (lib/page-hide.ts), which writes once
  // after every stage: only queued edits, with the erase they were made
  // against. A matrix's draft stays on the device instead (US-03 AC5). A
  // closing tab fires no blur, so focus still in the PSA row or the weight box
  // is moved out first: its blur saves it, with its own checks. The fields' waiting
  // save and a committed PSA are then staged at once, not on the timer or a
  // promise, which would run after the write (US-06 AC15; Brad 2026-11-03:
  // weight, waist or BP save on tab close). iOS kills a hidden tab, so hiding
  // stages the same, but leaves an unfinished PSA row alone: it waits for its
  // date (Brad 2026-11-03, "Wait for the date").
  useEffect(() => onPageHide(closing => {
    const focused = document.activeElement;
    if (closing && focused instanceof HTMLElement && leftOnClose(focused)) focused.blur();
    profileTimer.flush();
    stagePendingSave();
    // The waiting medication, screening and supplement saves, each with the
    // erase it was made against, so the write holds them (US-06 AC13).
    flushListSaves();
  }), [stagePendingSave, profileTimer]);
}

export function useForgetRecord({ setInputs, clearForErase, cancelPendingSave, profileTimer, markSaved, dropListSaves, units }: {
  setInputs: Dispatch<SetStateAction<Partial<HealthInputs>>>;
  clearForErase: RecordState['clearForErase'];
  cancelPendingSave: LongitudinalSave['cancelPendingSave'];
  profileTimer: ProfileSave['profileTimer'];
  markSaved: ProfileSave['markSaved'];
  dropListSaves: ListSaves['dropListSaves'];
  units: ReturnType<typeof useUnits>['record'];
}) {
  // "Delete all my data": once the erase moves, the screen forgets the old
  // record, on the device and on screen. The matrices' drafts and the Lp(a)
  // check's answers too: a failed write's store holds the erased copy. Stored
  // originals go by the session's rule, never by the page (US-11 AC6).
  const forgetRecord = useCallback(() => {
    clearOffFileAfterErase(); // the legacy blob, then the second DRAFTS_CLEARED when the write lands; kept, since on a failed write the session clears nothing
    setInputs({});
    clearForErase();
    cancelPendingSave();
    profileTimer.cancel();
    // A save the form scheduled before the erase is pre-erase (US-16 AC2a).
    dropListSaves();
    markSaved({}); units.erased(); // the units shown stay (US-34 AC7a, Q3); held or unsaved ones go
  }, [cancelPendingSave, profileTimer, markSaved, dropListSaves, units]);
  return forgetRecord;
}
