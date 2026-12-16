import { useState, useEffect, useCallback, useRef, type MutableRefObject } from 'react';
import { chatContextOf, type ChatContextPayload } from '@roadmap/health-core/chat-context';
import type { ChatPrefetchData } from '../components/ChatSection';
import type { useChatEdits } from '../components/ChatEdits';
import { listConversations } from '../lib/chat-api';
import { panelDomId } from '../components/BottomTabBar';
import { activeCellIn } from '../components/NumericInputCell';

// HealthTool's chat: the list fetched ahead, the cell a chat edit reveals on a phone, and what the chat reads as it sends.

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
      setPrefetch(current => current === request ? { epoch, data } : current);
    });
    return () => setPrefetch(null);
  }, [floating, epoch]);

  // Closing releases the first panel's list, even if it is still on the way (US-15 AC109).
  useEffect(() => {
    if (!open) return;
    return () => setPrefetch(null);
  }, [open]);

  return prefetch?.epoch === epoch ? prefetch.data : null; // US-11 AC2g
}

export function useRevealCell(isMobileRef: MutableRefObject<boolean>, tabIds: string) {
  // US-16 AC2 on a phone: after a chat edit switches to My data, the filled
  // cell (a matrix's highlighted cell, or the plain field) is scrolled to the
  // middle, clear of the tab bar, and focused. After the commit, so after the
  // tab's own scroll restore. On desktop the chat stays where it is: the
  // table opens (US-62 AC11) and the focus stays in the chat.
  const [revealCell, setRevealCell] = useState<{ field: string; grid: boolean } | null>(null);
  useEffect(() => {
    if (!revealCell || !isMobileRef.current) return;
    const cell = activeCellIn(document.getElementById(panelDomId(tabIds, 'health'))) ?? document.getElementById(revealCell.field);
    cell?.scrollIntoView({ block: 'center' });
    cell?.focus({ preventScroll: true });
  }, [revealCell]);
  return [revealCell, setRevealCell] as const;
}

type ContextArgs = Parameters<typeof chatContextOf>;

export function useChatSectionProps({ planInputs, unitSystem, medications, screenings, bloodTestHistory, vitalsHistory, prefetchedData, chatEditTarget }: {
  planInputs: ContextArgs[0];
  unitSystem: ContextArgs[1];
  medications: ContextArgs[2];
  screenings: ContextArgs[3];
  bloodTestHistory: ContextArgs[4];
  vitalsHistory: ContextArgs[4];
  prefetchedData: ChatPrefetchData | null;
  chatEditTarget: ReturnType<typeof useChatEdits>['chatEditTarget'];
}) {
  // The chat reads its context as each message is sent (useChatState), through
  // one reader that never changes, so the chat's send handler is not rebuilt
  // on every keystroke. chatContextOf builds it here as it does for the blog
  // bubble and the chatbot embed: the plan's inputs and the dated history.
  const chatContextRef = useRef<() => ChatContextPayload | null>(() => null);
  chatContextRef.current = () => chatContextOf(
    planInputs, unitSystem, medications, screenings, [...bloodTestHistory, ...vitalsHistory],
  );
  const readChatContext = useCallback(() => chatContextRef.current(), []);

  const chatSectionProps = {
    isLoggedIn: true,
    guestInputs: readChatContext,
    prefetchedData,
    onProposeEdit: chatEditTarget,
  };
  return chatSectionProps;
}
