// The longitudinal save (US-03, US-06 AC15): what the form's vitals (the
// onboarding's weight box, a chat edit with no grid on screen) and the PSA
// hold, and what a matrix passes, saved by the one routing rule
// (matrix-save.ts), one save after another, then the record re-read.
// The fields save 500 ms after they are left (scheduleLongitudinalSave), or at
// once (flushLongitudinalSave); a departure stages the waiting save at once
// (stagePendingSave). HealthTool owns the form; this owns the queue.
import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { HealthInputs } from '@roadmap/health-core/types';
import { METRIC_TO_FIELD, type ApiMeasurement } from '@roadmap/health-core/mappings';
import { inputRangeFault } from '@roadmap/health-core/validation';
import { localDay } from '@roadmap/health-core/merge';
import { DAY_NOT_HAPPENED } from '@roadmap/health-core/lab-series';
import type { UnitSystem } from '@roadmap/health-core/units';
import { activeRowIndex, routeTasksToSaves, slotOf, type CorrectFn, type Refused, type SaveTask } from '../lib/matrix-save';
import { addMeasurement, bulkSaveMeasurements, correctValue, getBackendKind, getShownErase, loadAllHistorySync } from '../lib/roadmap-data';
import { healthWritesAllowed } from '../lib/storage';
import { trackProductEvent } from '../lib/server-api';
import { ensureIsoDatetime } from '../lib/recordedAt';
import { useDebouncedSave } from '../lib/useDebouncedSave';
import { START, transition, type LongitudinalEvent } from '../lib/longitudinal-save-machine';

/** A correction the store answered; a success is counted (name only). */
export const countedCorrection = async (id: string, newValue: number, erase: string) => {
  const status = await correctValue(id, newValue, erase);
  if (status === 'ok') trackProductEvent('correction_made');
  return status;
};

/** Save `tasks` by the one routing rule against the store's own rows, read as it
 *  writes (never the page's copy): an empty slot is added, the expected row
 *  corrected by `onCorrect`. The store is synchronous, so every write is staged
 *  before this returns; only the answers wait. The single-topic widgets save here too (US-74 AC4),
 *  `counted` false: they count an added measure once the store has kept it (review C8). */
export function saveTasksToStore(tasks: SaveTask[], erase: string, onCorrect: CorrectFn, counted = true): Promise<Refused> {
  return routeTasksToSaves(
    tasks,
    loadAllHistorySync(),
    async (date, metric, value) => {
      const { status } = await addMeasurement(metric, value, ensureIsoDatetime(date), erase, counted);
      return status === 'inserted' ? 'ok' : status === 'duplicate' ? 'changed' : status === 'future' ? { refused: DAY_NOT_HAPPENED } : status;
    },
    (id, newValue) => onCorrect(id, newValue, erase),
    // Both halves of a new blood pressure in one batch, as the widget saves its pair (US-02 AC16).
    async (date, systolic, diastolic) => {
      const recordedAt = ensureIsoDatetime(date);
      const row = (metricType: string, value: number) => ({ metricType, value, recordedAt, source: 'manual' as const });
      const written = await bulkSaveMeasurements([row('systolic_bp', systolic), row('diastolic_bp', diastolic)], erase, counted);
      return written.saved.length === 2 ? 'ok' : written.futureRows ? { refused: DAY_NOT_HAPPENED } : written.errorCount ? 'error' : written.skippedDuplicates ? 'changed' : 'invalid';
    },
  );
}

interface LongitudinalSaveDeps {
  inputs: Partial<HealthInputs>;
  setInputs: Dispatch<SetStateAction<Partial<HealthInputs>>>;
  history: ApiMeasurement[];
  unitOverrides: Record<string, UnitSystem>;
  unitSystem: UnitSystem;
  reread: () => Promise<unknown>;
  flushPendingProfileSave: (erase: string) => Promise<boolean>;
  /** The unit each first-time weight or waist was typed in (US-03 AC3). */
  typedIn: MutableRefObject<Partial<Record<keyof HealthInputs, { value: unknown; unit: UnitSystem }>>>;
}

export function useLongitudinalSave({
  inputs, setInputs, history, unitOverrides, unitSystem, reread,
  flushPendingProfileSave, typedIn,
}: LongitudinalSaveDeps) {
  // The save's one state (lib/longitudinal-save-machine.ts): how many saves are writing, and the PSA row.
  // `machine` holds it for the saves, which read the commit as they run; `shown` is its copy for the render.
  const machine = useRef(START);
  const [shown, setShown] = useState(START);
  const step = useCallback((event: LongitudinalEvent) => {
    machine.current = transition(machine.current, event);
    setShown(machine.current);
  }, []);
  const isSavingLongitudinal = shown.saves.phase === 'saving';
  const psaDate = shown.psa.date;
  const setPsaDate = useCallback((date: string | null) => step({ type: 'picked', date }), [step]);
  // The saves in order, each after the last (see handleSaveLongitudinal): the queue's tail, not a mode.
  const savesRef = useRef<Promise<unknown>>(Promise.resolve());

  // Save typed values by the one routing rule (matrix-save.ts), against the
  // store's own rows, then re-read the record. The matrices pass their cells;
  // with none, it saves the form's weight (and a committed PSA). Saves run
  // one after another, so two asked for at once (a press on Save as PDF
  // leaves a matrix, and saves the fields) both land. Resolves with what was
  // refused, slot by slot, so the caller keeps only that.
  // `erase`: as asked for, not as the queued save runs (US-16 AC2a).
  // `now`: the page is leaving or hiding, so the writes are staged before this
  // returns, ahead of the caller's synchronous flush; the re-read follows if
  // the page stays (US-06 AC15).
  const handleSaveLongitudinal = useCallback((tasks?: SaveTask[], erase = getShownErase(), now = false): Promise<Refused> => {
    // The form's weight, naming the row the page shows for today ("Replaces
    // 82 kg"), in the unit it was typed in. A matrix saves its own draft, on
    // the day the draft is dated (review of 2026-09-24). A chat waist or
    // pressure sent before the whole form opens waits in `inputs` for the
    // grid, unconfirmed, so no form save takes it (US-16 AC1, H72). The
    // prostate section's PSA takes the day picked beside it, or today until
    // one is picked; a day after today (or none) saves no PSA, and the field
    // says so (US-06 AC15).
    const fromForm = (): SaveTask[] => {
      const today = localDay(new Date());
      const shown = activeRowIndex(history);
      // A PSA saves only once its row is committed (left, ticked, Enter, or
      // departure), so another field's save never takes it under a day not
      // yet chosen (US-06 AC15). The commit holds the value and the day as
      // committed; the first form save to run takes it and writes exactly
      // those, whenever that save was asked.
      const psa = machine.current.psa;
      if (psa.phase === 'committed') step({ type: 'taken' });
      return [['weight'], ['psa']].flatMap((metrics): SaveTask[] => {
        if (metrics[0] === 'psa' && psa.phase !== 'committed') return [];
        const date = metrics[0] === 'psa' && psa.phase === 'committed' ? psa.day : today;
        if (!date || date > today) return [];
        const field = METRIC_TO_FIELD[metrics[0]];
        const typed = typedIn.current[field];
        const unit = typed && typed.value === inputs[field] ? typed.unit : unitOverrides[field] ?? unitSystem;
        const task: SaveTask = { date, values: {}, expected: {}, unit };
        for (const metric of metrics) {
          const value = metric === 'psa' && psa.phase === 'committed' ? psa.value : inputs[METRIC_TO_FIELD[metric]] as number | undefined;
          // US-02 AC5: a value out of range stays in its field, its error shown,
          // and is never sent (the record's slot rule has no range check, D4b).
          if (value === undefined || inputRangeFault(METRIC_TO_FIELD[metric], value)) continue;
          task.values[metric] = value;
          task.expected[metric] = shown.get(slotOf(date, metric))?.id ?? null;
        }
        return Object.keys(task.values).length > 0 ? [task] : [];
      });
    };

    const write = (toSave: SaveTask[]) => saveTasksToStore(toSave, erase, countedCorrection);

    const finish = async (toSave: SaveTask[], staged: Promise<Refused>): Promise<Refused> => {
      step({ type: 'started' });
      try {
        const refused = await staged;
        await reread();

        // What the fields saved leaves the form, in one update. A copy left in
        // `inputs` outranked the saved row in the plan and the chat, and the
        // next save of the fields wrote it again, under today (2026-09-24).
        // A number typed there while the save ran is not what was saved, and
        // stays for the next save (US-03 AC3). A matrix's save leaves the form
        // alone: its values were never in it, and a field's value equal to
        // one it saved, for another day, is not what it saved.
        if (!tasks) {
          setInputs(prev => {
            const next = { ...prev };
            for (const t of toSave) {
              for (const [metric, value] of Object.entries(t.values)) {
                const field = METRIC_TO_FIELD[metric];
                if (!refused.has(slotOf(t.date, metric)) && next[field] === value) delete next[field];
              }
            }
            return next;
          });
          // A saved PSA puts its date box back to today, so it never reads "Replaces" the value just saved.
          if (toSave.some(t => t.values.psa !== undefined && !refused.has(slotOf(t.date, 'psa')))) step({ type: 'psaSaved' });
        }
        return refused;
      } finally {
        step({ type: 'ended' });
      }
    };
    if (now) {
      if (getBackendKind() === 'local' && !healthWritesAllowed()) return Promise.resolve(new Map());
      const toSave = tasks ?? fromForm();
      return toSave.length ? finish(toSave, write(toSave)) : Promise.resolve(new Map());
    }
    const save = async (): Promise<Refused> => {
      // Keep the profile and saved values consistent across the debounce.
      await flushPendingProfileSave(erase);
      const toSave = tasks ?? fromForm();
      return toSave.length ? finish(toSave, write(toSave)) : new Map();
    };
    const run = savesRef.current.then(save);
    savesRef.current = run.catch(() => {});
    return run;
    // setInputs, step and the refs are stable; flushPendingProfileSave is read from the render that last rebuilt this, as before the move.
  }, [inputs, history, unitOverrides, unitSystem, reread]);

  // Auto-save on blur / Enter for InputPanel longitudinal fields. The
  // 500ms debounce batches systolic→diastolic tab transitions into one
  // save; Enter flushes immediately.
  //
  // The ref mirror is load-bearing: the debounced closure must read the
  // latest `handleSaveLongitudinal` at fire-time, not at schedule-time.
  // Without it, systolic blur captures `inputs={sys:118}`, the save runs,
  // CLEARS inputs.systolicBp, then diastolic blur captures already-cleared
  // inputs and saves only diastolic — two POSTs instead of one batched.
  const handleSaveLongitudinalRef = useRef(handleSaveLongitudinal);
  handleSaveLongitudinalRef.current = handleSaveLongitudinal;
  // The fields' save waiting on the timer holds the erase it was asked under;
  // departure takes it and runs it with `now` (US-06 AC15).
  const longitudinalDebounce = useDebouncedSave<(now?: boolean) => void>(500);
  const scheduleLongitudinalSave = useCallback(() => {
    const erase = getShownErase(); // as the field was left, not as the timer fires
    longitudinalDebounce.schedule((now = false) => { void handleSaveLongitudinalRef.current(undefined, erase, now); });
  }, [longitudinalDebounce]);
  const flushLongitudinalSave = useCallback(() => {
    longitudinalDebounce.commit(() => { void handleSaveLongitudinalRef.current(); });
  }, [longitudinalDebounce]);
  // The PSA row is committed (US-06 AC15): left, or at once on its tick or Enter. The commit takes the value
  // the box holds now, from the latest render, as the save ref above does.
  const inputsNow = useRef(inputs);
  inputsNow.current = inputs;
  const commitPsa = useCallback((now: boolean) => {
    step({ type: 'committed', value: inputsNow.current.psa, today: localDay(new Date()) });
    if (now) flushLongitudinalSave(); else scheduleLongitudinalSave();
  }, [step, flushLongitudinalSave, scheduleLongitudinalSave]);

  /** The page is going: the fields' waiting save is written at once, with the erase it was asked under. */
  const stagePendingSave = useCallback(() => longitudinalDebounce.take()?.(true), [longitudinalDebounce]);

  /** An erase: the fields' waiting save was asked of the old record, so it goes, timer and all (US-03 AC9),
   *  and so does a PSA commit, which holds an old value (US-16 AC2a). */
  const cancelPendingSave = useCallback(() => { longitudinalDebounce.cancel(); step({ type: 'taken' }); }, [longitudinalDebounce, step]);
  /** A save the page needs landed now (an upload's re-read): the waiting one runs at once. */
  const flushPendingSave = useCallback(() => longitudinalDebounce.flush(), [longitudinalDebounce]);

  /** The save the page hands down: one function for the page's life, running the latest save when called,
   *  so a keystroke never redraws the grids that take it. */
  const saveLatest = useCallback((...args: Parameters<typeof handleSaveLongitudinal>) => handleSaveLongitudinalRef.current(...args), []);

  return {
    handleSaveLongitudinal: saveLatest, scheduleLongitudinalSave, flushLongitudinalSave, commitPsa, stagePendingSave,
    cancelPendingSave, flushPendingSave, isSavingLongitudinal, psaDate, setPsaDate,
  };
}
