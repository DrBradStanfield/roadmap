import { useId, useRef } from 'react';
import { describedBy } from '../lib/aria';
import { useBpPair } from '../lib/useBpPair';
import { ACTIVE_CELL } from './NumericInputCell';

// The caller must commit only a complete in-range pair. Moving from systolic to diastolic never saves.

export function BpInputCell({
  nameOf, sys, dia, clash, onSysChange, onDiaChange, onEnter, pinned, backfill, active,
}: {
  /** A box's spoken name, with its day (`cellName`). */
  nameOf: (half: string) => string;
  sys: string;
  dia: string;
  /** Why the pair cannot be saved as it stands (`SAME_SLOT`). */
  clash?: string;
  onSysChange: (v: string) => void;
  onDiaChange: (v: string) => void;
  onEnter: () => void;
  /** 2nd-from-right column highlight. */
  pinned?: boolean;
  /** Style as an empty-slot backfill cell. */
  backfill?: boolean;
  /** Flash the filled BP cell on chatbot prefill. */
  active?: boolean;
}) {
  const cellRef = useRef<HTMLDivElement>(null);
  const { diaRef, onKey, onBeforeInput, settle, handleSysChange, handleDiaChange, pairError, sysError, diaError } = useBpPair({ sys, dia, clash, onSysChange, onDiaChange, onEnter });
  // Do not put errors in a `title` attribute; it would be captured with the page.
  const id = useId();
  const [sysErrorId, diaErrorId] = [`${id}sys`, `${id}dia`];
  const diaOwnError = diaError && diaError !== sysError;
  // Both wrappers need `bt-cell-value` to keep the columns aligned.
  const wrapperClass = backfill
    ? `bt-cell-value bt-cell-backfill${pinned ? ' bt-cell-pinned' : ''}`
    : 'bt-cell-value bt-cell-input bt-cell-draft';
  const focusSysFromShell: React.MouseEventHandler<HTMLDivElement> = (e) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    cellRef.current?.querySelector('input')?.focus();
  };
  return (
    <div ref={cellRef} className={wrapperClass} onClick={focusSysFromShell}>
      <div className="bt-vitals-bp-inputs">
        <input className={`bt-input${active ? ` ${ACTIVE_CELL}` : ''}${sysError ? ' bt-input-error' : ''}`}
               inputMode="numeric" pattern="[0-9]*" placeholder="sys" size={1} aria-label={nameOf('Systolic blood pressure')}
               aria-invalid={!!sysError} aria-describedby={describedBy(sysError && sysErrorId, diaOwnError && diaError === pairError && diaErrorId)}
               value={sys} onChange={e => handleSysChange(e.target.value)} onBeforeInput={onBeforeInput} onKeyDown={onKey} onBlur={settle}/>
        <span className="bt-vitals-bp-sep">/</span>
        <input ref={diaRef} className={`bt-input${active ? ` ${ACTIVE_CELL}` : ''}${diaError ? ' bt-input-error' : ''}`}
               inputMode="numeric" pattern="[0-9]*" placeholder="dia" size={1} aria-label={nameOf('Diastolic blood pressure')}
               aria-invalid={!!diaError} aria-describedby={describedBy(diaError && (diaOwnError ? diaErrorId : sysErrorId))}
               value={dia} onChange={e => handleDiaChange(e.target.value)} onBeforeInput={onBeforeInput} onKeyDown={onKey} onBlur={settle}/>
      </div>
      <div className="bt-cell-foot">
        {sysError && <span id={sysErrorId} className="bt-input-error-text">{sysError}</span>}
        {diaOwnError && <span id={diaErrorId} className="bt-input-error-text">{diaError}</span>}
      </div>
    </div>
  );
}
