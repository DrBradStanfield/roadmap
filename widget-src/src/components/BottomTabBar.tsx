import { useLayoutEffect, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { CHAT_BUBBLES } from './icons';

export type TabId = 'health' | 'chat' | 'account';

const TABS: Array<{ id: TabId; label: string; icon: ReactNode }> = [
  {
    id: 'health',
    label: 'My health',
    icon: <><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M12 11.5c-1.6-2.2-4.5-1-3.6 1.2.6 1.4 3.6 3.3 3.6 3.3s3-1.9 3.6-3.3c.9-2.2-2-3.4-3.6-1.2zM7 7h10" /></>,
  },
  {
    id: 'chat',
    label: 'Chat',
    icon: CHAT_BUBBLES,
  },
  {
    id: 'account',
    label: 'Account',
    icon: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="10" r="3" /><path d="M6.3 18.4c1.3-1.9 3.3-3 5.7-3s4.4 1.1 5.7 3" /></>,
  },
];

export const tabDomId = (prefix: string, tab: TabId) => `${prefix}-tab-${tab}`;
export const panelDomId = (prefix: string, tab: TabId) => `${prefix}-panel-${tab}`;

// Keep the bar sticky inside the widget. Fixed positioning would float it over the page.
export function BottomTabBar({ activeTab, onTabChange, idPrefix, barRef }: {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  idPrefix: string;
  barRef?: RefObject<HTMLDivElement>;
}) {
  // Tells the page the active tab so its hero tops My health only.
  // Runs in a layout effect before the parent's layout effect restores scroll.
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-hr-tab', activeTab);
    return () => document.documentElement.removeAttribute('data-hr-tab');
  }, [activeTab]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.findIndex((t) => t.id === activeTab);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const tab = TABS[(next + TABS.length) % TABS.length].id;
    onTabChange(tab);
    document.getElementById(tabDomId(idPrefix, tab))?.focus();
  };
  return (
    <div ref={barRef} className="hr-tabbar no-print" role="tablist" aria-label="Sections" onKeyDown={onKeyDown}>
      {TABS.map(({ id, label, icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={tabDomId(idPrefix, id)}
          aria-selected={activeTab === id}
          aria-controls={panelDomId(idPrefix, id)}
          tabIndex={activeTab === id ? 0 : -1}
          className={`hr-tab${activeTab === id ? ' hr-tab--active' : ''}`}
          onClick={() => onTabChange(id)}
        >
          <svg className="hr-tab-icon" viewBox="0 0 24 24" aria-hidden="true">{icon}</svg>
          <span className="hr-tab-label">{label}</span>
        </button>
      ))}
    </div>
  );
}
