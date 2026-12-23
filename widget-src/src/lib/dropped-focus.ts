// Safari can focus the nearest focusable ancestor instead of a clicked button.
export function focusDropped(target: Element): boolean {
  const now = document.activeElement;
  return !now || now === document.body || now.contains(target);
}
