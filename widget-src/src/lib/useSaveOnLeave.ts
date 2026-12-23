// Putting the page away keeps the draft on the device and writes nothing.
// A touch that becomes a scroll cancels the pointer. A half-typed "3." must not be saved as 3.

import { useEffect, useRef, type RefObject } from 'react';

export function useSaveOnLeave(root: RefObject<HTMLElement>, save: () => unknown): void {
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    // The page focuses the chat's cell on a phone. Focus alone must not save an unreviewed value.
    // iOS leaves focus in a cell after a tap on blank space. Typing there must count as entering again.
    let inside = false;
    const pressedOutside = new Set<number>();
    const within = (e: Event) => !!root.current?.contains(e.target as Node);
    const leave = () => {
      if (!inside) return;
      inside = false;
      saveRef.current();
    };
    // Safari never focuses the date picker button, but the press lands inside.
    const onPointerDown = (e: PointerEvent) => {
      if (within(e)) {
        inside = true;
        pressedOutside.delete(e.pointerId);
      } else pressedOutside.add(e.pointerId);
    };
    const onPointerCancel = (e: PointerEvent) => { pressedOutside.delete(e.pointerId); };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside.delete(e.pointerId) && !within(e)) leave();
    };
    const onFocusIn = (e: FocusEvent) => { if (!within(e)) leave(); };
    const onUse = (e: Event) => { if (within(e)) inside = true; };
    // WebKit sends no focusin when Tab lands on a date input.
    // Releasing Escape or Cmd on the chat's focused cell is not entering it.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      if (within(e)) inside = true;
      else leave();
    };

    const listeners = [
      ['pointerdown', onPointerDown],
      ['pointercancel', onPointerCancel],
      ['pointerup', onPointerUp],
      ['focusin', onFocusIn],
      ['input', onUse],
      ['keyup', onKeyUp],
    ] as const;
    for (const [type, listener] of listeners) document.addEventListener(type, listener as EventListener, true);
    return () => {
      for (const [type, listener] of listeners) document.removeEventListener(type, listener as EventListener, true);
    };
  }, [root]);
}
