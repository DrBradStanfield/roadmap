import { useMemo } from 'react';
import { type CreatinineDay, type HealthInputs, type HealthResults, isSex } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { localDay } from '@roadmap/health-core/merge';
import { loadDerivedSeries } from '../lib/roadmap-data';
import type { useRecordState } from './useRecordState';
import type { useUnits } from './useUnits';

// What My health draws beside the plan: its tiles, the worked-out rows and the eGFR's day and source.
type RecordState = ReturnType<typeof useRecordState>;

export function usePlanRows({ inputs, results, unitSystem, metricUnitOverrides, history, labValueHistory, planInputs }: {
  inputs: Partial<HealthInputs>;
  results: HealthResults | null;
  unitSystem: UnitSystem;
  metricUnitOverrides: ReturnType<typeof useUnits>['metricUnitOverrides'];
  history: RecordState['history'];
  labValueHistory: RecordState['labValueHistory'];
  planInputs: Partial<HealthInputs> & CreatinineDay;
}) {
  // The plan's tiles, once: under the onboarding, and on their rows' pages (US-62 AC25, AC26).
  const sex = isSex(inputs.sex) ? inputs.sex : undefined;
  const tiles = useMemo(
    () => (results ? statTiles(results, { unitSystem, unitOverrides: metricUnitOverrides, sex }) : []),
    [results, unitSystem, metricUnitOverrides, sex],
  );
  // My health's worked-out rows (US-62 AC21), read again as the record's rows or profile change.
  // The rows' data follows `history` and the lab rows, both read again after every save and
  // remote change; the profile is the screen's, so a typed height counts before its save lands.
  const series = useMemo(() => loadDerivedSeries({
    heightCm: inputs.heightCm, sex: inputs.sex, birthYear: inputs.birthYear, birthMonth: inputs.birthMonth,
  }), [history, labValueHistory, inputs.heightCm, inputs.sex, inputs.birthYear, inputs.birthMonth]);
  // The day and source of the plan's eGFR, for its row (the plan's own pick, withLabEgfr).
  const egfrFromLab = !!(results?.eGFRFromLab || results?.limits?.labEgfr);
  const egfrDay = egfrFromLab ? planInputs.labEgfrDate : results?.eGFR !== undefined ? planInputs.creatinineDay ?? localDay(new Date()) : undefined;
  // One object while the day and source hold, so the rows memoised on it stay put (US-62 AC57).
  const egfrSource = egfrFromLab ? 'lab' as const : 'calculated' as const;
  const egfrCurrent = useMemo(() => (egfrDay ? { day: egfrDay, source: egfrSource } : null), [egfrDay, egfrSource]);
  return { sex, tiles, series, egfrCurrent };
}
