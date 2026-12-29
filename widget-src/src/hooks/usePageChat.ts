import { useState, useEffect, useCallback, useRef, type MutableRefObject } from 'react';
import { chatContextOf, type ChatContextPayload, type ShownUnits } from '@roadmap/health-core/chat-context';
import type { ChatPrefetchData } from '../components/ChatSection';
import type { useChatEdits } from '../components/ChatEdits';
import { listConversations } from '../lib/chat-api';
import { panelDomId } from '../components/BottomTabBar';
import { activeCellIn } from '../components/NumericInputCell';

type ChatPrefetch = { epoch: number; data: ChatPrefetchData | null };

export function useChatPrefetch(floating: boolean, epoch: number, open: boolean) {
  const [prefetch, setPrefetch] = useState<ChatPrefetch | null>(null);
  useEffect(() => {
    if (!floating) return;
    const request = { epoch, data: null };
    setPrefetch(request);
    listConversations().then((result) => {
      if (!result) return;
      const data = { conversations: result.conversations, messages: [], activeConversationId: null };
      // Closing the panel must discard even a list still on the way.
      setPrefetch(current => current === request ? { epoch, data } : current);
    });
    return () => setPrefetch(null);
  }, [floating, epoch]);

  useEffect(() => {
    if (!open) return;
    return () => setPrefetch(null);
  }, [open]);

  return prefetch?.epoch === epoch ? prefetch.data : null;
}

export function useRevealCell(isMobileRef: MutableRefObject<boolean>, tabIds: string) {
  const [revealCell, setRevealCell] = useState<{ field: string; grid: boolean } | null>(null);
  useEffect(() => {
    if (!revealCell || !isMobileRef.current) return;
    // Scroll after the tab restores its position, clear of the tab bar.
    // On desktop keep focus in the chat.
    const cell = activeCellIn(document.getElementById(panelDomId(tabIds, 'health'))) ?? document.getElementById(revealCell.field);
    cell?.scrollIntoView({ block: 'center' });
    cell?.focus({ preventScroll: true });
  }, [revealCell]);
  return [revealCell, setRevealCell] as const;
}

type ContextArgs = Parameters<typeof chatContextOf>;

export function useChatSectionProps({ planInputs, unitSystem, shownUnits, medications, screenings, bloodTestHistory, vitalsHistory, prefetchedData, chatEditTarget }: {
  planInputs: ContextArgs[0];
  unitSystem: ContextArgs[1];
  shownUnits: ShownUnits;
  medications: ContextArgs[2];
  screenings: ContextArgs[3];
  bloodTestHistory: ContextArgs[4];
  vitalsHistory: ContextArgs[4];
  prefetchedData: ChatPrefetchData | null;
  chatEditTarget: ReturnType<typeof useChatEdits>['chatEditTarget'];
}) {
  // Read context at send time. Keep the reader stable across keystrokes.
  const chatContextRef = useRef<() => ChatContextPayload | null>(() => null);
  chatContextRef.current = () => ({
    ...chatContextOf(planInputs, unitSystem, medications, screenings, [...bloodTestHistory, ...vitalsHistory]), ...shownUnits,
  });
  const readChatContext = useCallback(() => chatContextRef.current(), []);

  const chatSectionProps = {
    isLoggedIn: true,
    guestInputs: readChatContext,
    prefetchedData,
    onProposeEdit: chatEditTarget,
  };
  return chatSectionProps;
}
