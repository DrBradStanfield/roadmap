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

// Count only the event name on success.
export const countedCorrection = async (id: string, newValue: number, erase: string) => {
  const status = await correctValue(id, newValue, erase);
  if (status === 'ok') trackProductEvent('correction_made');
  return status;
};

// Read the store's own rows at write time, never the page's copy. Stage every write before returning.
// Single-topic widgets pass `counted` false and count only after the store keeps the measure.
export function saveTasksToStore(tasks: SaveTask[], erase: string, onCorrect: CorrectFn, counted = true): Promise<Refused> {
  return routeTasksToSaves(
    tasks,
    loadAllHistorySync(),
    async (date, metric, value) => {
      const { status } = await addMeasurement(metric, value, ensureIsoDatetime(date), erase, counted);
      return status === 'inserted' ? 'ok' : status === 'duplicate' ? 'changed' : status === 'future' ? { refused: DAY_NOT_HAPPENED } : status;
    },
    (id, newValue) => onCorrect(id, newValue, erase),
    // Save both halves of a new blood pressure in one batch.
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
  // The unit each first-time weight or waist was typed in.
  typedIn: MutableRefObject<Partial<Record<keyof HealthInputs, { value: unknown; unit: UnitSystem }>>>;
}

export function useLongitudinalSave({
  inputs, setInputs, history, unitOverrides, unitSystem, reread,
  flushPendingProfileSave, typedIn,
}: LongitudinalSaveDeps) {
  // Saves read the commit as they run. `shown` is the copy for rendering.
  const machine = useRef(START);
  const [shown, setShown] = useState(START);
  const step = useCallback((event: LongitudinalEvent) => {
    machine.current = transition(machine.current, event);
    setShown(machine.current);
  }, []);
  const isSavingLongitudinal = shown.saves.phase === 'saving';
  const psaDate = shown.psa.date;
  const setPsaDate = useCallback((date: string | null) => step({ type: 'picked', date }), [step]);
  const savesRef = useRef<Promise<unknown>>(Promise.resolve());

  // Keep refused slots. Pass the erase from when the save was requested.
  // On departure, `now` must stage writes before the caller's synchronous flush.
  const handleSaveLongitudinal = useCallback((tasks?: SaveTask[], erase = getShownErase(), now = false): Promise<Refused> => {
    // Chat waist and pressure values in `inputs` await grid confirmation. No form save takes them.
    const fromForm = (): SaveTask[] => {
      const today = localDay(new Date());
      const shown = activeRowIndex(history);
      // The first form save to run takes the committed PSA value and day together.
      // Another field's save must never take a PSA before its day is chosen.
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
          // Never send out-of-range values. The record's slot rule has no range check.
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

        // A copy left in `inputs` overrides the saved row and can be saved again under today.
        // Keep later edits and refused values. A matrix save must leave the form alone.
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
          const psa = toSave.find(t => t.values.psa !== undefined && !refused.has(slotOf(t.date, 'psa')));
          if (psa) step({ type: 'psaSaved', date: psa.date });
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
  }, [inputs, history, unitOverrides, unitSystem, reread]);

  // Read the latest save handler when the timer fires so debounced saves see current inputs.
  const handleSaveLongitudinalRef = useRef(handleSaveLongitudinal);
  handleSaveLongitudinalRef.current = handleSaveLongitudinal;
  const longitudinalDebounce = useDebouncedSave<(now?: boolean) => void>(500);
  const scheduleLongitudinalSave = useCallback(() => {
    const erase = getShownErase(); // Capture the erase when the field is left, before the timer fires.
    longitudinalDebounce.schedule((now = false) => { void handleSaveLongitudinalRef.current(undefined, erase, now); });
  }, [longitudinalDebounce]);
  const flushLongitudinalSave = useCallback(() => {
    longitudinalDebounce.commit(() => { void handleSaveLongitudinalRef.current(); });
  }, [longitudinalDebounce]);
  const inputsNow = useRef(inputs);
  inputsNow.current = inputs;
  const commitPsa = useCallback((now: boolean) => {
    step({ type: 'committed', value: inputsNow.current.psa, today: localDay(new Date()) });
    if (now) flushLongitudinalSave(); else scheduleLongitudinalSave();
  }, [step, flushLongitudinalSave, scheduleLongitudinalSave]);

  const stagePendingSave = useCallback(() => longitudinalDebounce.take()?.(true), [longitudinalDebounce]);

  // On erase, discard both the waiting save and the PSA commit. Both belong to the old record.
  const cancelPendingSave = useCallback(() => { longitudinalDebounce.cancel(); step({ type: 'taken' }); }, [longitudinalDebounce, step]);
  const flushPendingSave = useCallback(() => longitudinalDebounce.flush(), [longitudinalDebounce]);

  const saveLatest = useCallback((...args: Parameters<typeof handleSaveLongitudinal>) => handleSaveLongitudinalRef.current(...args), []);

  return {
    handleSaveLongitudinal: saveLatest, scheduleLongitudinalSave, flushLongitudinalSave, commitPsa, stagePendingSave,
    cancelPendingSave, flushPendingSave, isSavingLongitudinal, psaDate, setPsaDate,
  };
}
