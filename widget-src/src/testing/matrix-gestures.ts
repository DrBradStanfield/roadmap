import { act, fireEvent } from '@testing-library/react';

export function press(el: HTMLElement): void {
  fireEvent.pointerDown(el);
  act(() => el.focus());
  fireEvent.pointerUp(el);
}

// Cancelling mousedown prevents browser focus. The button stays down until releaseMouse.
export function pressMouse(el: HTMLElement): void {
  fireEvent.pointerDown(el);
  if (fireEvent.mouseDown(el)) act(() => el.focus());
}

export function releaseMouse(el: HTMLElement): void {
  fireEvent.pointerUp(el);
  fireEvent.mouseUp(el);
  fireEvent.click(el);
}

// In Safari the editor can blur without the button taking focus.
export function pressWithoutFocus(el: HTMLElement): void {
  fireEvent.pointerDown(el);
  act(() => (document.activeElement as HTMLElement | null)?.blur());
}

export function typeInto(input: HTMLInputElement, value: string): void {
  press(input);
  fireEvent.change(input, { target: { value } });
}

// On iOS a tap on blank space can leave focus on the cell. Type into the already focused cell.
export function typeWithoutTap(input: HTMLInputElement, value: string): void {
  fireEvent.input(input, { target: { value } });
}

export function pickDraftDate(matrix: HTMLElement, day: string): void {
  const dateCell = matrix.querySelector('.bt-header-row .bt-cell-draft-date') as HTMLElement;
  fireEvent.pointerDown(dateCell); // Safari never gives the button focus
  fireEvent.pointerUp(dateCell);
  fireEvent.click(dateCell);
  const dateInput = dateCell.querySelector('input[type="date"]') as HTMLInputElement;
  act(() => dateInput.focus());
  fireEvent.change(dateInput, { target: { value: day } });
  act(() => dateInput.blur()); // iOS "Done"
}

/** Leaves `document.visibilityState` hidden until `showPage()` restores it. */
export function hidePage(): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
}

export function showPage(): void {
  delete (document as { visibilityState?: unknown }).visibilityState;
}

export const turnFrom = (unit: 'si' | 'conventional') => () => ({ from: unit, to: unit === 'si' ? 'conventional' as const : 'si' as const });
