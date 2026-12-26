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
  // RoadmapStore is authoritative. Never replay the retired v1 cache into it.
  useEffect(() => {
    async function loadData() {
      // Never show a record read under a stale erase identity. A newer erase brings its own read.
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
        await mirrorRecord(result, () => getEraseIdentity() === erase ? undefined : null, first ? labValueHistory : undefined);
      } else {
        // Clear the mirror when no record exists so neither chat nor the embed sends an erased copy.
        writeMirror(NO_RECORD);
      }
      firstReadShown(); // Opens saves.
    }

    void loadData().catch(firstReadFailed);
  }, [eraseStore, firstReadShown, firstReadFailed]);
}

export function useRecordEdits(ownSave: RecordApply['ownSave']) {
  const handleCorrectValue = useCallback<CorrectFn>(async (id, newValue, erase) => {
    const status = await countedCorrection(id, newValue, erase);
    if (status === 'ok') await ownSave();
    return status;
  }, [ownSave]);

  const moveTest = useMemo<MoveTestApi>(() => ({
    preview: previewMove,
    move: async (from, to, expectedIds, keep, erase) => {
      const outcome = await moveBloodTest(from, to, expectedIds, keep, erase);
      if (outcome.status === 'ok') {
        // Count the move by event name only.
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
  // iOS can kill hidden tabs. Stage queued edits synchronously with their original erase identities.
  // Timers and promises run too late for the single write. Matrix drafts stay on device.
  useEffect(() => onPageHide(closing => {
    // Closing fires no blur for PSA, pack-years or weight. If a hidden page keeps the focus, PSA waits for its date and pack-years for its last digit.
    const focused = document.activeElement;
    if (closing && focused instanceof HTMLElement && leftOnClose(focused)) focused.blur();
    profileTimer.flush();
    stagePendingSave();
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
  // A failed write can leave the erased copy in the store. Clear drafts and Lp(a) answers too.
  // Only the session decides when to clear stored originals.
  const forgetRecord = useCallback(() => {
    clearOffFileAfterErase();
    setInputs({});
    clearForErase();
    // Pending saves still belong to the erased record.
    cancelPendingSave();
    profileTimer.cancel();
    dropListSaves();
    markSaved({}); units.erased(); // Shown units stay. Held or unsaved units go.
  }, [cancelPendingSave, profileTimer, markSaved, dropListSaves, units]);
  return forgetRecord;
}
