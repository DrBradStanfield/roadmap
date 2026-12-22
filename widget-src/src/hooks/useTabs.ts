import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { stickyTop } from '../lib/reveal';
import { panelDomId, type TabId } from '../components/BottomTabBar';

/** `isPhone` means the 768px layout. */
export function useTabs(rootRef: RefObject<HTMLDivElement | null>, isPhone: boolean) {
  const [activeTab, setActiveTab] = useState<TabId>('health');
  const tabIds = useId();
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const scrollByTab = useRef<Partial<Record<TabId, number>>>({});
  const scrollOnSwitch = useRef(false);
  const chatCardRef = useRef<HTMLDivElement>(null);
  const tabBarRef = useRef<HTMLDivElement>(null);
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
    const sticky = stickyTop();
    const panel = document.getElementById(panelDomId(tabIds, activeTab));
    const card = chatCardRef.current && panel?.contains(chatCardRef.current) ? chatCardRef.current : null;
    const inset = panel && card ? card.getBoundingClientRect().top - panel.getBoundingClientRect().top : 0;
    chatTopAtSwitch.current = Math.round(sticky + inset);
    rootRef.current?.style.setProperty('--hr-chat-top', `${chatTopAtSwitch.current}px`);
    rootRef.current?.style.setProperty('--hr-tabbar-h', `${Math.round(tabBarRef.current?.getBoundingClientRect().height ?? 51)}px`);
    const top = (panel?.getBoundingClientRect().top ?? 0) - sticky;
    // The theme's smooth scrolling would slide the page from the top.
    if (saved !== undefined) window.scrollTo({ top: saved, behavior: 'instant' });
    else if (top !== 0) window.scrollTo({ top: window.scrollY + top, behavior: 'instant' });
    if (saved !== undefined || top === 0 || !panel) return;
    // A shrinking panel can clamp the page at its end.
    const frame = requestAnimationFrame(() => {
      const offset = panel.getBoundingClientRect().top - stickyTop();
      if (Math.abs(offset) > 1) window.scrollTo({ top: window.scrollY + offset, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeTab]);
  // Theme rows can push the message box under the tab bar after a switch.
  // WebKit's bounce past the page's top gives a negative scrollY.
  useEffect(() => {
    const root = rootRef.current;
    const card = chatCardRef.current;
    if (!isPhone || activeTab !== 'chat' || !root || !card) return;
    // After crossing 768px and back, the CSS variable may still hold a lower fit.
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
