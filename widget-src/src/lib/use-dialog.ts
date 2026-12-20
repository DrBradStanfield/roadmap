/**
 * Shared mechanics for the native <dialog> lightboxes (the standalone's backend
 * picker and history, and the document viewer, US-14 AC7a). showModal() on
 * mount = top-layer + real focus trap + native Escape; plus the <html> scroll
 * lock (the page scrolls on <html>, so body alone doesn't stop it in Chrome). Closing unmounts the dialog, and a
 * removed dialog gives the focus back to nothing (only close() does), so the
 * cleanup returns it to the control that opened the dialog (US-09 AC34). The
 * caller names that control, from the click's `currentTarget`: Safari does not
 * focus a clicked button or link, so `document.activeElement` at opening is
 * whatever held the focus before, and focusing it jumps the page (US-14 AC15).
 * In src/lib, not standalone/, because src must never import standalone.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** `opener`: the control that opened the dialog, or null when none did; read once, on the first render.
 *  `lockScroll: false` leaves the page's scroll alone, for a dialog that stands in for one that never locks it (the
 *  upload window's frame, US-12 AC34): a lock there moves the page by a scrollbar's width where scrollbars take space. */
export function useModalDialog(opener: HTMLElement | null, { lockScroll = true, suspended = false } = {}): React.RefObject<HTMLDialogElement> {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [returnTo] = useState(opener);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    // Keep the opener mounted for the value page's Back, but release the focus trap before the page focuses.
    if (suspended) {
      dialog?.close();
      return;
    }
    dialog?.showModal();
    // A dialog's own first focus, where it names one: its title, so a tap draws no ring on a button.
    dialogRef.current?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    // The host page's own values, each kept: `overflow` reads '' when only one of them is set (US-14 AC7a).
    const html = document.documentElement.style;
    const prior = [html.overflowX, html.overflowY];
    if (lockScroll) html.overflowX = html.overflowY = 'hidden';
    return () => {
      if (lockScroll) [html.overflowX, html.overflowY] = prior;
    };
  }, [lockScroll, suspended]);
  // Return focus only after unmount, when the page behind the dialog can receive it.
  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      // Gone (a delete took its row) or never known: the focus is left alone (US-14 AC15). So is a focus the person
      // has since moved outside the dialog (US-12 AC34): only one left on the dialog, or on nothing, goes back.
      const now = document.activeElement;
      const left = !now || now === document.body || !!dialog?.contains(now);
      if (left && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, [returnTo]);
  return dialogRef;
}
