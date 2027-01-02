import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { CellUnit } from '@roadmap/health-core/cell-unit';
import { METRIC_TO_FIELD } from '@roadmap/health-core/mappings';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import type { MetricType, UnitSystem } from '@roadmap/health-core/units';
import type { UploadState } from '@roadmap/health-core/upload-flow';
import { readyFits } from '@roadmap/health-core/upload-list-page';
import { lostReplaces, reviewedWrites } from '@roadmap/health-core/upload-review';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';
import type { useUploadFlow } from '../hooks/useUploadFlow';
import { useLpaUnit } from '../lib/lpa-unit';
import { getDocumentArchiveMode, recordFileSync } from '../lib/roadmap-data';
import { reviewCounts } from '../lib/upload-review-counts';
import { uploadScreens } from '../lib/upload-screens';
import type { UploadEngine } from '../storage/upload-save-store';
import { UploadList } from './UploadList';

type Flow = ReturnType<typeof useUploadFlow>;

// The empty record is for display only. Save fails without an open record.
let noRecord: ReturnType<typeof createEmptyFile> | null = null;
const emptyRecord = () => (noRecord ??= createEmptyFile({ deviceId: 'web', now: new Date(0).toISOString() }));

export interface UploadReviewListProps {
  flow: Flow;
  engine: UploadEngine;
  unitSystem: UnitSystem;
  metricUnitOverrides?: Partial<Record<MetricType, UnitSystem>>;
  // Set the unit the chip names. Do not toggle it.
  setFieldUnit?: (field: string, to: UnitSystem) => void;
  person?: ScreeningPerson;
  discard: (counts: ReturnType<typeof reviewCounts>) => void;
}

export function UploadReviewList({ flow, engine, unitSystem, metricUnitOverrides, setFieldUnit, person, discard }: UploadReviewListProps) {
  const [lpaUnit, setLpaUnit] = useLpaUnit(unitSystem);
  const unitOf = useCallback((m: MetricType): CellUnit => (m === 'lpa' ? lpaUnit : metricUnitOverrides?.[m] ?? unitSystem), [lpaUnit, metricUnitOverrides, unitSystem]);
  const record = recordFileSync() ?? emptyRecord();
  const cloud = getDocumentArchiveMode() === 'cloud';
  const see = (s: UploadState) => uploadScreens(engine, s, record, new Date().toISOString(), cloud, unitOf, person);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `see` reads exactly these
  const { list, view, page } = useMemo(() => see(flow.upload), [flow.upload, engine, record, cloud, unitOf, person]);
  // The run whose "Show all" the person opened.
  const openedAll = useRef<number | null>(null);
  const counts = (saved: boolean) => {
    const s = flow.live.current;
    return reviewCounts(see(s).review, s, openedAll.current === s.run, saved);
  };

  // If another writer moves a Replace target, drop the Replace and untick its value.
  useEffect(() => {
    const s = flow.live.current;
    const lost = lostReplaces(engine.uploadReview(s, record, new Date().toISOString()), s);
    if (lost.length) flow.send({ type: 'replacesLost', lost });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- judged again only when the record changes
  }, [record, engine]);

  const { send } = flow;
  useEffect(() => {
    const ids = readyFits(page);
    if (ids.length && flow.live.current === flow.upload) send({ type: 'fitsShown', ids });
  }, [page.fits, flow.live, flow.upload, send]);

  return (
    <UploadList
      list={list} view={view} page={page}
      choose={(id, change) => send({ type: 'chose', id, change, now: new Date().toISOString() })}
      // send must be synchronous so reread sees a blur or Enter commit before any press.
      reread={() => see(flow.live.current).view}
      save={() => {
        const s = flow.live.current;
        // Pass what the reviewed page would write so Save can name anything skipped on the current record.
        const shown = see(s);
        flow.save(reviewedWrites(shown.review), counts(true), readyFits(shown.page));
      }}
      stop={() => send({ type: 'stop' })}
      retry={() => send({ type: 'retry', id: 'all' })}
      cancel={() => (flow.phase === 'reading' ? flow.cancel() : discard(counts(false)))}
      done={flow.close}
      unitTo={(metric, unit) => setFieldUnit?.(METRIC_TO_FIELD[metric], unit as UnitSystem)}
      lpaUnitTo={setLpaUnit}
      openedAll={() => { openedAll.current = flow.live.current.run; }}
    />
  );
}
