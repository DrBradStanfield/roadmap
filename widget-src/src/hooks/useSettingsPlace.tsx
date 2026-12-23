import { useState, useEffect, useCallback, useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react';
import { isPageDrop } from '../lib/useValuePage';
import { PersonButton } from '../components/SettingsSheet';
import type { TabId } from '../components/BottomTabBar';

// Where HealthTool's Settings open, and how they close.
export function useSettingsPlace({ settingsOpen, setSettingsOpen, isMobile, activeTab, selectTab, titleRef, isMobileRef }: {
  settingsOpen: boolean;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  isMobile: boolean;
  activeTab: TabId;
  selectTab: (tab: TabId) => void;
  titleRef: RefObject<HTMLHeadingElement>;
  isMobileRef: MutableRefObject<boolean>;
}) {
  // Desktop: Settings open in My health's place, behind the person button. A phone: they are
  // the Account tab (US-62 AC34), so leaving them (an erase) lands on My health's title.
  const personRef = useRef<HTMLButtonElement>(null);
  const [accountHost, setAccountHost] = useState<HTMLFieldSetElement | null>(null);
  const settingsShown = isMobile ? activeTab === 'account' : settingsOpen;
  const toggleSettings = useCallback(() => setSettingsOpen(open => !open), []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    if (isMobileRef.current) selectTab('health');
    requestAnimationFrame(() => (isMobileRef.current ? titleRef.current : personRef.current)?.focus());
  }, [selectTab]);
  // Back closes Settings, as it closes a value page (US-62 AC24).
  useEffect(() => {
    if (!settingsOpen) return;
    const onPop = (event: PopStateEvent) => { if (!isPageDrop(event)) closeSettings(); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [settingsOpen, closeSettings]);
  const personButton = <PersonButton onClick={toggleSettings} buttonRef={personRef} open={settingsOpen}/>;
  return { accountHost, setAccountHost, settingsShown, closeSettings, personButton };
}
