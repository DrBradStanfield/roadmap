import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { transition, type AboutCardFocus, type FocusEvent } from '../lib/about-card-move-machine';
import type { PanelOnboarding } from './useOnboarding';

export function useAboutCardMove(aboutYouLow: boolean, onProfileLeft: PanelOnboarding['profileLeft'], panelRef: RefObject<HTMLDivElement | null>) {
  const aboutRef = useRef<HTMLDivElement>(null);
  const flipFrom = useRef<Map<Element, number> | null>(null);
  const focus = useRef<AboutCardFocus>({ phase: 'idle' });
  const send = (event: FocusEvent) => {
    const [next, action] = transition(focus.current, event);
    focus.current = next;
    if (action !== 'leave' || !onProfileLeft?.()) return;
    // React commits the move after this handler returns.
    flipFrom.current = new Map([...(panelRef.current?.children ?? [])].map(el => [el, el.getBoundingClientRect().top]));
  };
  const capture = {
    onBlurCapture: aboutYouLow ? undefined : (e: React.FocusEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget)) send(e.relatedTarget ? 'blurOutside' : 'blurWithoutTarget');
    },
    onPointerDownCapture: () => send('press'),
    onPointerUpCapture: () => {
      // Keep the press through this click. A later press owns its own release.
      // The identity check requires a fresh { phase: 'pressed' } object for each press.
      const press = focus.current;
      if (press.phase === 'pressed') setTimeout(() => {
        if (focus.current === press) send('release');
      }, 0);
    },
    onPointerCancelCapture: () => send('release'),
    onFocusCapture: () => send('focusInside'),
  };
  useEffect(() => {
    if (aboutYouLow) return;
    const outside = (e: Event) => {
      if (!aboutRef.current?.contains(e.target as Node)) send('outside');
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  });
  useLayoutEffect(() => {
    const from = flipFrom.current;
    flipFrom.current = null;
    if (!from || !aboutYouLow || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const rise = { duration: 400, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
    const travel = { duration: 450, easing: 'cubic-bezier(0.45, 0, 0.2, 1)' };
    for (const el of panelRef.current?.children ?? []) {
      const top = from.get(el);
      const dy = top === undefined ? 0 : top - el.getBoundingClientRect().top;
      if (Math.abs(dy) >= 1) el.animate?.([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], el === aboutRef.current ? travel : rise);
    }
    aboutRef.current?.querySelector('.prefill-fields-wrapper')?.animate?.([{ opacity: 0 }, { opacity: 1 }], travel);
  }, [aboutYouLow]);
  return { ref: aboutRef, ...capture };
}
