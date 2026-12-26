import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Pass the click's currentTarget on the first render. Safari does not focus a clicked button or link.
// Using the previous activeElement can jump the page.
export function useModalDialog(opener: HTMLElement | null, { lockScroll = true, suspended = false, fallback }: { lockScroll?: boolean; suspended?: boolean; fallback?: HTMLElement | null } = {}): React.RefObject<HTMLDialogElement> {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [returnTo] = useState({ opener, fallback });
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    // Keep the opener mounted for Back, but release the focus trap before the page takes focus.
    if (suspended) {
      dialog?.close();
      return;
    }
    dialog?.showModal();
    dialogRef.current?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    // Lock <html>. Locking body alone doesn't stop scrolling in Chrome.
    // Keep both axes. `overflow` reads '' when only one is set.
    const html = document.documentElement.style;
    const prior = [html.overflowX, html.overflowY];
    // `lockScroll: false` avoids shifting the page by a scrollbar's width where scrollbars take space.
    if (lockScroll) html.overflowX = html.overflowY = 'hidden';
    return () => {
      if (lockScroll) [html.overflowX, html.overflowY] = prior;
    };
  }, [lockScroll, suspended]);
  // Removing a dialog does not restore focus. Return it after unmount.
  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      // Leave focus alone if the person has moved it outside the dialog.
      const now = document.activeElement;
      const left = !now || now === document.body || !!dialog?.contains(now);
      if (!left) return;
      if (returnTo.opener?.isConnected) returnTo.opener.focus({ preventScroll: true });
      else returnTo.fallback?.focus();
    };
  }, [returnTo]);
  return dialogRef;
}
