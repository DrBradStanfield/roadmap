import { useRef, useState, type MutableRefObject } from 'react';
import type { CellUnit } from '@roadmap/health-core/cell-unit';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import type { MetricType } from '@roadmap/health-core/units';
import { transition, type UploadEvent, type UploadState } from '@roadmap/health-core/upload-flow';
import { lostReplaces, reviewedWrites, uploadReview } from '@roadmap/health-core/upload-review';
import { uploadScreens } from '../lib/upload-screens';
import { UploadList } from '../components/UploadList';

type UnitOf = (m: MetricType) => CellUnit;

export interface ListHost {
  state: () => UploadState;
  record: () => RoadmapFile;
  send: (e: UploadEvent) => void;
  /** Another writer changed the record; any Replace the review lost is dropped. */
  setRecord: (r: RoadmapFile) => void;
  /** Each test's own unit stays when the unit system changes. */
  setUnits: (unitOf: UnitOf) => void;
  units: () => UnitOf;
  /** Only events the screen sent, in order. */
  sent: UploadEvent[];
  presses: Array<{ metric: MetricType; unit: CellUnit }>;
  see: () => ReturnType<typeof engineSee>;
}

export const engineSee = (s: UploadState, record: RoadmapFile, now: string, unitOf: UnitOf) => uploadScreens({ uploadReview }, s, record, now, false, unitOf);

export function UploadListHost({ initial, record, now, unitOf = () => 'si', host }: {
  initial: UploadState; record: RoadmapFile; now: string; unitOf?: UnitOf; host?: MutableRefObject<ListHost | null>;
}) {
  const live = useRef({ s: initial, record, base: unitOf, own: {} as Partial<Record<MetricType, CellUnit>> });
  const [, redraw] = useState(0);
  const sent = useRef<UploadEvent[]>([]);
  const presses = useRef<ListHost['presses']>([]);
  const send = (e: UploadEvent) => {
    const step = transition(live.current.s, e);
    if (step.state === live.current.s) return;
    live.current = { ...live.current, s: step.state };
    redraw((n) => n + 1);
  };
  const units = (): UnitOf => { const { base, own } = live.current; return (m) => own[m] ?? base(m); };
  const see = () => engineSee(live.current.s, live.current.record, now, units());
  const press = (metric: MetricType, unit: CellUnit) => {
    presses.current.push({ metric, unit });
    live.current = { ...live.current, own: { ...live.current.own, [metric]: unit } };
    redraw((n) => n + 1);
  };
  const handle: ListHost = {
    state: () => live.current.s,
    record: () => live.current.record,
    send,
    setRecord: (r) => {
      live.current = { ...live.current, record: r };
      const lost = lostReplaces(uploadReview(live.current.s, r, now), live.current.s);
      if (lost.length) send({ type: 'replacesLost', lost });
      redraw((n) => n + 1);
    },
    setUnits: (u) => { live.current = { ...live.current, base: u }; redraw((n) => n + 1); },
    units,
    sent: sent.current,
    presses: presses.current,
    see,
  };
  if (host) host.current = handle;
  const { list, view, page } = see();
  const screen = (e: UploadEvent) => { sent.current.push(e); send(e); };
  return (
    <UploadList
      list={list} view={view} page={page}
      choose={(id, change) => screen({ type: 'chose', id, change, now })}
      reread={() => see().view}
      save={() => screen({ type: 'saveStarted', reviewed: reviewedWrites(see().review) })}
      stop={() => screen({ type: 'stop' })}
      retry={() => screen({ type: 'retry', id: 'all' })}
      cancel={() => screen({ type: 'discard' })}
      done={() => screen({ type: 'close' })}
      unitTo={press}
      lpaUnitTo={(unit) => press('lpa', unit)}
    />
  );
}
