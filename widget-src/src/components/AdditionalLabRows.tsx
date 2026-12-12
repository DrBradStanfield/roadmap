// US-21 — stored `labValues` (tests beyond the core 8 matrix), grouped by
// panel, collapsed by default, icon per group. Expanded groups render in the
// SAME date-column matrix layout as the core blood-test table (AC1), reusing
// its cells, scroller and CSS vars, and its saved-value editor: a value is
// corrected in place, like a core one (AC5).

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { groupLabValues, type LabRowsIcon, type LabValueGroup } from '@roadmap/health-core/lab-series';
import { countLabValuePoints, labGroupMatrix } from '../lib/lab-rows';
import { AddLabTest } from './AddLabTest';
import { UnitChip } from './UnitChip';
import { BatchDateCell, ValueCell, useLiveRegion } from './MatrixSavedCells';
import type { MoveHeaders } from './MoveTestPanel';
import { trackProductEvent } from '../lib/server-api';
import type { CorrectFn } from '../lib/matrix-save';
import type { ApiLabValue } from '../lib/api-types';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';

function GroupIcon({ icon }: { icon: LabRowsIcon }) {
  const common = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true } as const;
  switch (icon) {
    case 'kidney':
      return (
        <svg {...common}>
          <path d="M6 2.5C3.5 2.5 2 4.8 2 7.5S3.5 13.5 6 13.5c1.3 0 1.6-1 1.6-2.2 0-1-.6-1.4-.6-2.3 0-1.1 1-1.3 1-2.5 0-1.2-1-1.4-1-2.5C7 3 6.8 2.5 6 2.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
          <path d="M7.6 8h4.9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
        </svg>
      );
    case 'liver':
      return (
        <svg {...common}>
          <path d="M2 8.5c0-3 2.6-5.5 6.2-5.5 3.6 0 5.8 2.2 5.8 4.6 0 2.8-2.3 4.9-6 4.9-1.4 0-2.2.6-3.4.6C2.9 13.1 2 11.2 2 8.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
        </svg>
      );
    case 'droplet':
      // Two blood cells (the 'hormones' icon is already a droplet).
      return (
        <svg {...common}>
          <circle cx="5.6" cy="6.1" r="2.9" stroke="currentColor" strokeWidth="1.2"/>
          <circle cx="10.6" cy="10" r="2.9" stroke="currentColor" strokeWidth="1.2"/>
          <path d="M4.3 6.1a1.3 1.3 0 0 1 1.3-1.3" stroke="currentColor" strokeWidth="1" strokeLinecap="round"/>
        </svg>
      );
    case 'thyroid':
      return (
        <svg {...common}>
          <path d="M8 5.2C7 3.6 4.8 3 3.4 4c-1.4 1-1.5 3-.2 4 1 .8 2.2.6 3-.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
          <path d="M8 5.2c1-1.6 3.2-2.2 4.6-1.2 1.4 1 1.5 3 .2 4-1 .8-2.2.6-3-.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
          <path d="M8 5.2v3.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
        </svg>
      );
    case 'hormones':
      return (
        <svg {...common}>
          <path d="M8 2.5c1.8 2.3 3.2 4.5 3.2 6.3a3.2 3.2 0 1 1-6.4 0c0-1.8 1.4-4 3.2-6.3Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
        </svg>
      );
    case 'vitamins':
      return (
        <svg {...common}>
          <rect x="3" y="6.2" width="10" height="5.6" rx="2.8" stroke="currentColor" strokeWidth="1.2"/>
          <line x1="8" y1="6.2" x2="8" y2="11.8" stroke="currentColor" strokeWidth="1.2"/>
        </svg>
      );
    case 'flame':
      return (
        <svg {...common}>
          <path d="M8 2.8c.3 1.6-1.8 2.6-1.8 4.6a2.3 2.3 0 0 0 4.6.2c.7.9.9 1.9.9 2.6a3.7 3.7 0 0 1-7.4 0C4.3 8 5.3 6.3 5.3 5c0 .9.5 1.4.9 1.4C6.6 4.6 7.6 3.6 8 2.8Z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/>
        </svg>
      );
    case 'flask':
    default:
      return (
        <svg {...common}>
          <path d="M6.3 2.6h3.4M6.8 2.6v3.6L4 11.4a1.4 1.4 0 0 0 1.2 2.1h5.6a1.4 1.4 0 0 0 1.2-2.1L9.2 6.2V2.6" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/>
          <line x1="5.3" y1="9.2" x2="10.7" y2="9.2" stroke="currentColor" strokeWidth="1.1"/>
        </svg>
      );
  }
}

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true"
         className={`alr-chevron${expanded ? ' alr-chevron--open' : ''}`}>
      <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

// The same single-scroller matrix as BloodTestTimeline (rows = tests,
// columns = dates, sticky name cell, newest column pinned). Memoised: a group
// once opened stays mounted, and its lab values do not change as the user
// types elsewhere in the form.
const LabGroupMatrix = memo(function LabGroupMatrix({ group, onCorrect, move }: { group: LabValueGroup; onCorrect?: CorrectFn; move?: MoveHeaders }) {
  const { dates, points } = useMemo(() => labGroupMatrix(group), [group]);
  // A group opens while the table shows, after the table placed its grids: open at the newest date.
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (scrollRef.current) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth; }, []);
  const [say, cellMessages] = useLiveRegion('bt-cell-messages');
  return (
    <div className="bt-timeline alr-matrix">
      <div className="bt-timeline-body">
        <div ref={scrollRef} className="bt-timeline-scroll">
          <div className="bt-timeline-scroll-inner" style={{ '--bt-col-count': dates.length } as React.CSSProperties}>
            <div className="bt-row bt-header-row">
              <div className="bt-cell-name bt-cell-header">Metric</div>
              {/* A lab-only day moves from here; the move takes the whole test, core values too (US-04 AC5). */}
              {dates.map((d, i) => <BatchDateCell key={d} date={d} pinned={i === dates.length - 1} move={move}/>)}
              <div className="bt-row-filler"/>
            </div>
            {group.series.map((s, idx) => (
              <div key={s.seriesKey} className={`bt-row${idx === group.series.length - 1 ? ' bt-row-last' : ''}`}>
                <div className="bt-cell-name">
                  <div className="bt-name-label">{s.label}</div>
                  <UnitChip label={s.unit} title="The unit this value is stored in"/>
                  {s.mixedUnits && <div className="bt-ref-label">Units vary between reports</div>}
                </div>
                {dates.map((d, i) => {
                  const p = points[s.seriesKey]?.[d];
                  const pinned = i === dates.length - 1;
                  if (!p) {
                    // The space holds the cell open — theme `div:empty
                    // { display:none }` collapses truly empty cells (gotcha).
                    return <div key={d} className={`bt-cell-value bt-cell-empty${pinned ? ' bt-cell-pinned' : ''}`}>{' '}</div>;
                  }
                  return (
                    <ValueCell key={d} value={p.value} comparator={p.comparator} unit={s.mixedUnits ? p.unit : undefined}
                               rowId={p.id} status={null} pinned={pinned} onCorrect={onCorrect} say={say}
                               onActivate={() => move?.onHeld(d, true)} onDeactivate={() => move?.onHeld(d, false)}/>
                  );
                })}
                <div className="bt-row-filler"/>
              </div>
            ))}
          </div>
        </div>
      </div>
      {cellMessages}
    </div>
  );
});

function LabGroupSection({ group, expanded, onToggle, onCorrect, move }: { group: LabValueGroup; expanded: boolean; onToggle: () => void; onCorrect?: CorrectFn; move?: MoveHeaders }) {
  // Once opened, the matrix stays mounted and is only hidden when the group
  // closes (US-21 AC5): a correction left open in it still saves, and one the
  // record refused is still there, with its reason, when the group reopens.
  const [opened, setOpened] = useState(expanded);
  const bodyRef = useRef<HTMLDivElement>(null);
  const toggle = () => {
    // Closing the group leaves its editor, as a click-away does. A tap on a
    // phone leaves the focus where it was, so take it out here.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && bodyRef.current?.contains(focused)) focused.blur();
    setOpened(true);
    onToggle();
  };
  return (
    <div className="alr-group">
      <button type="button" className="alr-group-header" aria-expanded={expanded} onClick={toggle}>
        <span className={`alr-group-icon alr-group-icon--${group.icon}`}><GroupIcon icon={group.icon}/></span>
        <span className="alr-group-label">{group.label}</span>
        <span className="alr-group-count">{group.series.length}</span>
        <ChevronIcon expanded={expanded}/>
      </button>
      {opened && (
        <div ref={bodyRef} style={expanded ? undefined : { display: 'none' }}>
          <LabGroupMatrix group={group} onCorrect={onCorrect} move={move}/>
        </div>
      )}
    </div>
  );
}

export function AdditionalLabRows({ labValues, coreValues, onAdded, onCorrect, move }: {
  labValues: ApiLabValue[]; onAdded?: () => void; onCorrect?: CorrectFn; move?: MoveHeaders;
  /** The core blood values, for the add form's same-day check only: never listed here (US-66 AC8). */
  coreValues?: ApiMeasurement[];
}) {
  const groups = useMemo(() => groupLabValues(labValues), [labValues]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const totalCount = useMemo(() => countLabValuePoints(groups), [groups]);
  useEffect(() => {
    if (totalCount > 0) trackProductEvent('lab_rows_viewed', { count: totalCount });
  }, [totalCount]);

  // With no data AND no add affordance there is nothing to show. When adding
  // is available (US-21 phase 2) the section renders so a user can record
  // their first test without uploading a report.
  if (groups.length === 0 && !onAdded) return null;

  const toggle = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div className="alr-wrap">
      <div className="alr-title">Additional blood tests</div>
      {groups.map(g => (
        <LabGroupSection key={g.id} group={g} expanded={expandedIds.has(g.id)} onToggle={() => toggle(g.id)} onCorrect={onCorrect} move={move}/>
      ))}
      {onAdded && <AddLabTest onAdded={onAdded} labValues={labValues} coreValues={coreValues} onCorrect={onCorrect}/>}
    </div>
  );
}
