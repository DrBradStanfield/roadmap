import { useId, useRef } from 'react';
import type { CellUnit } from '@roadmap/health-core/cell-unit';
import type { ChoiceChange } from '@roadmap/health-core/upload-choices';
import type { ListRow } from '@roadmap/health-core/upload-list';
import type { LpaUnit, MetricType } from '@roadmap/health-core/units';
import { pressureBoxText, typedFieldOf } from '@roadmap/health-core/typed-number';
import { REVIEW_CELL_TEXT } from '@roadmap/health-core/upload-text';
import { describedBy } from '../lib/aria';
import { refuseTypedPast } from '../lib/blood-test-cell';
import { rowLabelledBy, type ListNameIds } from '../lib/upload-list-names';
import { LpaUnitControl } from './LpaUnitControl';
import { insertedText } from './NumericInputCell';
import { UnitChip } from './UnitChip';

export interface RowEvents {
  // Pass the unit on screen as the person types. The draft keeps the first unit.
  type: (key: string, text: string, unit: CellUnit | null, unitLabel: string | null) => void;
  commit: () => void;
  focus: (key: string) => void;
  // True when there was a draft to drop. Otherwise Escape can close the dialog.
  escape: () => boolean;
  choose: (fileId: string, change: ChoiceChange) => void;
  // Commit any open draft before changing units.
  unitTo: (metric: MetricType, unit: CellUnit) => void;
  lpaUnitTo: (unit: LpaUnit) => void;
}

// While an input method composes, Enter picks a word.
export const draftKeys = (on: RowEvents) => (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter') { e.preventDefault(); on.commit(); }
  if (e.key === 'Escape' && on.escape()) e.stopPropagation();
};

// Blur can flip the box before the click. Capture what the person saw at press time.
// The intent is good for the next change only. Drop it on cancellation.
function usePress(checked: boolean, act: (on: boolean) => void) {
  const intent = useRef<boolean | null>(null);
  const claim = () => { intent.current = !checked; };
  const drop = () => { intent.current = null; };
  return {
    label: { onPointerDown: claim, onPointerCancel: drop, onPointerLeave: drop },
    box: {
      checked,
      onKeyDown: (e: React.KeyboardEvent) => { if (e.key === ' ') claim(); },
      onBlur: drop,
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => { const on = intent.current ?? e.target.checked; drop(); act(on); },
    },
  };
}

export function UploadListRow({ row, value, draftLabel, hidden, editable, on, names }: {
  row: ListRow; value: string; draftLabel: string | null; hidden: boolean; editable: boolean; on: RowEvents; names: ListNameIds;
}) {
  const id = useId();
  const [unitId, captionId, reasonsId, errorId, labelId, heldId, proposedId, printedId, replaceId] = ['unit', 'caption', 'reasons', 'error', 'label', 'held', 'proposed', 'printed', 'replace'].map((p) => `${id}${p}`);
  const caption = row.caption !== row.error ? row.caption : null;
  const held = row.replaces !== null ? row.held : null;
  // A test's name can be the person's own. Keep it in page text, never in an attribute.
  const namedBy = rowLabelledBy(row, labelId, names);
  const metric = row.shown.cell?.metric;
  const pressure = !!metric && typedFieldOf(metric) === 'pressure';
  const type = (text: string) => {
    const next = pressure ? pressureBoxText(value, text) : text;
    if (!pressure || next !== value) on.type(row.key, next, row.unit.typeIn, row.unit.label);
  };
  // A draft keeps the unit it was typed under. A unit press cannot change what it writes.
  const typing = draftLabel !== null;
  const proposing = !typing && row.typed === null;
  const unitLabel = draftLabel ?? row.unit.label;
  const toggle = typing ? null : row.unit.toggle;
  const lpa = typing ? null : row.unit.choices && row.unit.current;
  const tick = usePress(row.ticked, (ticked) => on.choose(row.fileId, { tick: row.ref, on: ticked }));
  const replace = usePress(row.replacing, (replacing) => on.choose(row.fileId, { replace: row.ref, correctsId: replacing ? row.replaces : null }));
  return (
    <li className={`upload-list-row upload-list-row--${row.status.kind}`} data-key={row.key} hidden={hidden} onFocus={() => on.focus(row.key)}>
      <label className="upload-list-check" {...tick.label}>
        <input
          type="checkbox" className="upload-list-tick" disabled={!editable}
          aria-labelledby={namedBy} data-at={row.input === 'none' ? row.key : undefined}
          {...tick.box}
        />
        <span id={labelId} className="upload-list-label">{row.label}</span>
      </label>
      <span className={`upload-list-value${row.reasons.length ? ' bt-cell-low-confidence' : ''}`}>
        {row.input === 'number' ? (
          <input
            type="text" inputMode={pressure ? 'numeric' : 'decimal'} size={1} className="bt-input upload-list-input" value={value} disabled={!editable}
            aria-labelledby={namedBy} aria-invalid={row.error !== null}
            aria-describedby={describedBy(unitId, row.printed && printedId, caption && captionId, row.reasons.length > 0 && reasonsId, row.error && errorId)}
            data-at={row.key}
            onChange={(e) => type(e.target.value)}
            onBeforeInput={pressure ? refuseTypedPast('pressure') : undefined}
            {...insertedText(value, type)}
            onBlur={on.commit}
            onKeyDown={draftKeys(on)}
          />
        ) : <span className="upload-list-number">{row.shown.text}</span>}
        <span id={lpa ? undefined : unitId} className="upload-list-unit">
          {lpa ? <LpaUnitControl unit={lpa} disabled={!editable} onChange={(u) => { if (editable) on.lpaUnitTo(u); }} />
            : toggle && metric ? <UnitChip label={unitLabel} disabled={!editable} onToggle={() => { if (editable) on.unitTo(metric, toggle); }} />
            : <span className="upload-list-unit-text">{unitLabel}</span>}
        </span>
        {/* Screen readers would read all three Lp(a) units. Describe only the one shown. */}
        {lpa && <span id={unitId} className="hr-sr-only">{unitLabel}</span>}
      </span>
      {row.printed && <p id={printedId} className="bt-cell-printed upload-list-printed">{row.printed}</p>}
      {(caption || held) && (
        <p id={captionId} className="upload-list-caption">
          {held && <><span id={heldId} className="upload-list-held">{held}</span>{' '}</>}
          {caption}
        </p>
      )}
      {row.replaces !== null && (
        <label className="upload-list-replace" {...replace.label}>
          <input
            type="checkbox" disabled={!editable} {...replace.box}
            aria-labelledby={row.replaceLabel ? replaceId : undefined}
            // Replace alone is ambiguous. Tie it to the row, saved value and proposed value.
            aria-describedby={describedBy(labelId, held && heldId, proposing && proposedId)}
          />
          {REVIEW_CELL_TEXT.replace}
          {row.replaceLabel && <span id={replaceId} hidden>{row.replaceLabel}</span>}
        </label>
      )}
      {/* Held text and drafts are not values Replace could write. */}
      {row.replaces !== null && proposing && <span id={proposedId} className="hr-sr-only">{`${row.shown.text} ${row.unit.label}`}</span>}
      {row.reasons.length > 0 && (
        <ul id={reasonsId} className="upload-list-reasons">
          {row.reasons.map((r) => <li key={r} className="bt-cell-question upload-list-reason">{r}</li>)}
        </ul>
      )}
      {row.error && <p id={errorId} className="upload-list-error">{row.error}</p>}
    </li>
  );
}
