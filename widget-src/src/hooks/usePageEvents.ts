import { useEffect, useRef } from 'react';
import { unreadableNote } from '@roadmap/health-core/readable-rows';
import { getUnreadableCount } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { observeVisibility } from '../lib/observe-visibility';
import type { TabId } from '../components/BottomTabBar';


export function useUnreadable() {
  // Keep unreadable entries unchanged and never show them. Send only the count.
  const unreadable = getUnreadableCount();
  const unreadableLine = unreadableNote(unreadable);
  useEffect(() => {
    if (unreadable > 0) trackProductEvent('record_unreadable_kept', { count: Math.min(unreadable, 1000) });
  }, [unreadable]);
  return { unreadable, unreadableLine };
}

export function useOpenEvents({ isMobile, hasSuggestions, fullForm, activeTab }: {
  isMobile: boolean;
  hasSuggestions: boolean;
  fullForm: boolean;
  activeTab: TabId;
}) {
  // Use the layout at mount. A later resize does not change it.
  useEffect(() => {
    trackProductEvent('tool_opened', { device: isMobile ? 'phone' : 'desktop' });
  }, []);

  // Use a margin, not a ratio: a tall page may never reach 25% visible.
  const sectionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hasSuggestions || !fullForm || (isMobile && activeTab !== 'health')) return;
    const el = sectionsRef.current;
    if (!el) return;
    return observeVisibility(el, (visible) => {
      if (visible) trackProductEvent('results_viewed');
    }, { rootMargin: '0px 0px -25% 0px' });
  }, [hasSuggestions, isMobile, activeTab, fullForm]);
  return sectionsRef;
}
