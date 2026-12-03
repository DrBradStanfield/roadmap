import { useEffect, useRef } from 'react';
import { unreadableNote } from '@roadmap/health-core/readable-rows';
import type { HealthResults } from '@roadmap/health-core/types';
import { getUnreadableCount } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { observeVisibility } from '../lib/observe-visibility';
import type { TabId } from '../components/BottomTabBar';

// HealthTool's product events: the entries kept unread, the tool opened, the plan's cards seen.

export function useUnreadable() {
  // US-65: entries this build could not read are kept unchanged and never
  // shown; one calm line says how many, read on every render so a re-read
  // that brings or clears them shows at once. Counted once per tab, count only.
  const unreadable = getUnreadableCount();
  const unreadableLine = unreadableNote(unreadable);
  useEffect(() => {
    if (unreadable > 0) trackProductEvent('record_unreadable_kept', { count: Math.min(unreadable, 1000) });
  }, [unreadable]);
  return { unreadable, unreadableLine };
}

export function useOpenEvents({ isMobile, results, fullForm, activeTab }: {
  isMobile: boolean;
  results: HealthResults | null;
  fullForm: boolean;
  activeTab: TabId;
}) {
  // US-62 AC4: the redesign's denominator, once per tab, with the layout chosen
  // at mount (a later resize does not change it). Shopify only, like every event.
  useEffect(() => {
    trackProductEvent('tool_opened', { device: isMobile ? 'phone' : 'desktop' });
  }, []); // at mount only

  // US-62 AC5: `results_viewed` once the plan's cards are on screen, not when
  // they mount. They show with My health's topics, once the onboarding is done
  // (`fullForm`, US-62 AC25), on a phone only on the My health tab. The topics'
  // top must be in the upper three quarters of the viewport (a margin, not a
  // ratio: a tall page never reaches 25% visible). Once per tab by the throttle.
  const hasSuggestions = (results?.suggestions?.length ?? 0) > 0;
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
