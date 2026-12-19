// The phone's tabs (US-20): which one shows, and each tab's own scroll
// position (AC6). The page scrolls, not the panel, so leaving a tab records
// the page's offset and coming back restores it; a tab not yet visited opens
// at the widget's top. On a switch it also sizes the chat's card to the
// screen between the sticky header and the tab bar (--hr-chat-top,
// --hr-tabbar-h on the widget root), measured once the new panel shows.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { stickyTop } from '../lib/reveal';
import { panelDomId, type TabId } from '../components/BottomTabBar';

/** `isPhone`: the 768px layout (useIsMobile), where the tabs and the chat card's sizing apply. */
export function useTabs(rootRef: RefObject<HTMLDivElement | null>, isPhone: boolean) {
  const [activeTab, setActiveTab] = useState<TabId>('health');
  /** The prefix of the tabs' and panels' DOM ids. */
  const tabIds = useId();
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const scrollByTab = useRef<Partial<Record<TabId, number>>>({});
  const scrollOnSwitch = useRef(false);
  /** The chat's card (ChatEmbed) and the tab bar (BottomTabBar), measured on a switch. */
  const chatCardRef = useRef<HTMLDivElement>(null);
  const tabBarRef = useRef<HTMLDivElement>(null);
  /** --hr-chat-top as measured on the last switch; the scroll fit below only ever lowers the card from it. */
  const chatTopAtSwitch = useRef(0);
  const selectTab = useCallback((tab: TabId) => {
    if (tab === activeTabRef.current) return;
    scrollByTab.current[activeTabRef.current] = window.scrollY;
    scrollOnSwitch.current = true;
    setActiveTab(tab);
  }, []);
  useLayoutEffect(() => {
    if (!scrollOnSwitch.current) return;
    scrollOnSwitch.current = false;
    const saved = scrollByTab.current[activeTab];
    // A first visit opens at the tab's panel, just under the theme's sticky header. The chat's
    // card is sized to the screen left between its own top (the header, then the card's measured
    // inset in its panel) and the tab bar (styles.css, --hr-chat-top, --hr-tabbar-h).
    const sticky = stickyTop();
    const panel = document.getElementById(panelDomId(tabIds, activeTab));
    const card = chatCardRef.current && panel?.contains(chatCardRef.current) ? chatCardRef.current : null;
    const inset = panel && card ? card.getBoundingClientRect().top - panel.getBoundingClientRect().top : 0;
    chatTopAtSwitch.current = Math.round(sticky + inset);
    rootRef.current?.style.setProperty('--hr-chat-top', `${chatTopAtSwitch.current}px`);
    rootRef.current?.style.setProperty('--hr-tabbar-h', `${Math.round(tabBarRef.current?.getBoundingClientRect().height ?? 51)}px`);
    const top = (panel?.getBoundingClientRect().top ?? 0) - sticky;
    // At once: the theme's smooth scrolling would slide the page from the top.
    if (saved !== undefined) window.scrollTo({ top: saved, behavior: 'instant' });
    else if (top !== 0) window.scrollTo({ top: window.scrollY + top, behavior: 'instant' });
    if (saved !== undefined || top === 0 || !panel) return;
    // A panel that shrinks can clamp the page at its end. The next frame checks the landing once
    // and scrolls once more; a switch or unmount before it cancels it, so it never runs later.
    const frame = requestAnimationFrame(() => {
      const offset = panel.getBoundingClientRect().top - stickyTop();
      if (Math.abs(offset) > 1) window.scrollTo({ top: window.scrollY + offset, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeTab]);
  // The card fits the screen only with the page at its panel. The theme's rows above the widget (a
  // 80px promo on drstanfield.com) push it lower when the page is scrolled up to them or when they
  // grow after the switch, and its foot went under the tab bar with the message box. While the
  // chat shows, the card's top is read again on each scroll, resize and change of the page's size,
  // and it never counts as higher than measured on the switch. Only on a phone: no desktop rule reads
  // it. WebKit's bounce past the page's top (a negative scrollY) is read as the top, so the card holds still.
  useEffect(() => {
    const root = rootRef.current;
    const card = chatCardRef.current;
    if (!isPhone || activeTab !== 'chat' || !root || !card) return;
    // The switch's measurement, not the variable: after a turn across 768px and back the variable
    // still holds the last fit, which may be lower (US-20 AC9a).
    const measured = chatTopAtSwitch.current;
    const fit = () => {
      const top = card.getBoundingClientRect().top + Math.min(0, window.scrollY);
      root.style.setProperty('--hr-chat-top', `${Math.max(measured, Math.round(top))}px`);
    };
    fit();
    window.addEventListener('scroll', fit, { passive: true });
    window.addEventListener('resize', fit);
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    resized?.observe(document.body);
    return () => {
      window.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
      resized?.disconnect();
    };
  }, [activeTab, isPhone]);

  return { activeTab, selectTab, tabIds, chatCardRef, tabBarRef };
}
