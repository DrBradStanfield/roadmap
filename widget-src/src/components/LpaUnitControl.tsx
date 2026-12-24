import { useRef, type KeyboardEvent } from 'react';
import { LPA_UNITS, type LpaUnit } from '@roadmap/health-core/units';

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function LpaUnitControl({ id, unit, onChange, disabled }: { /** Set on the unit in use. */ id?: string; unit: LpaUnit; onChange: (unit: LpaUnit) => void; disabled?: boolean }) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = STEP[e.key];
    if (!step || disabled) return;
    e.preventDefault();
    const next = (LPA_UNITS.indexOf(unit) + step + LPA_UNITS.length) % LPA_UNITS.length;
    buttons.current[next]?.focus();
    onChange(LPA_UNITS[next]);
  };
  return (
    <div className="bt-unit-segments" role="radiogroup" aria-label="Lp(a) unit" data-unit-control onKeyDown={onKeyDown}>
      {LPA_UNITS.map((u, i) => (
        <button
          key={u}
          id={u === unit ? id : undefined}
          ref={(el) => { buttons.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={u === unit}
          tabIndex={u === unit ? 0 : -1}
          className={`bt-unit-segment${u === unit ? ' bt-unit-segment--active' : ''}`}
          disabled={disabled}
          onClick={() => { if (u !== unit) onChange(u); }}
        >
          {u}
        </button>
      ))}
    </div>
  );
}
