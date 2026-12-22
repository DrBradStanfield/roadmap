import { useRef } from 'react';

export function ListDatePicker({ value, shown, empty, name, describedBy, disabled, at, onDay, onClear }: {
  /** YYYY-MM-DD, or '' for none. */
  value: string;
  /** The day in words, or what to pick. */
  shown: { text: string; id: string };
  empty: boolean;
  /** Use fixed words or page text IDs. Record text never sits in an attribute. */
  name: string | { by: string };
  describedBy?: string;
  disabled: boolean;
  /** The blocker key UploadList uses for focus on a refused Save. */
  at?: string;
  onDay: (day: string) => void;
  /** A cleared letter date is unknown. A cleared lab day is ignored. */
  onClear?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // Safari before 16 has no showPicker.
  const open = () => {
    const el = input.current;
    try { if (el?.showPicker) return el.showPicker(); } catch { /* the click below */ }
    el?.click();
  };
  return (
    <span className="upload-list-picker" data-at={at}>
      <button type="button" className={`upload-list-picker-button${empty ? ' upload-list-picker-button--empty' : ''}`}
        // The name replaces the button's content, so the day is read as its description.
        aria-label={typeof name === 'string' ? name : undefined} aria-labelledby={typeof name === 'string' ? undefined : name.by} aria-describedby={[shown.id, describedBy].filter(Boolean).join(' ')} disabled={disabled} onClick={open}>
        <span id={shown.id}>{shown.text}</span>
      </button>
      <input ref={input} type="date" tabIndex={-1} aria-hidden="true" className="bt-date-hidden-icon" value={value} disabled={disabled}
        onChange={(e) => { if (e.target.value) onDay(e.target.value); else onClear?.(); }} />
    </span>
  );
}
