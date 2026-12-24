export function UnitChip({ id, label, onToggle, title, disabled }: { id?: string; label: string; onToggle?: () => void; title?: string; disabled?: boolean }) {
  if (!onToggle) {
    return <span id={id} className="bt-unit-chip bt-unit-chip--static" title={title ?? 'This unit is fixed'}>{label}</span>;
  }
  // ValueCell knows its row's unit control by `data-unit-control`.
  return (
    <button type="button" id={id} className="bt-unit-chip" title="Click to switch units" data-unit-control disabled={disabled} onClick={onToggle}>
      {label}
    </button>
  );
}
