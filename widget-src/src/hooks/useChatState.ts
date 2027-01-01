import { Sentry } from '../lib/sentry';
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, useSyncExternalStore } from 'react';
import {
  listConversations,
  sendMessage,
  deleteConversation,
  type ChatApproach,
  type ChatConversation,
  type ChatDelta,
  type ChatMessage,
  type ChatPending,
} from '../lib/chat-api';
import { postSync, postInputSync, subscribeSync, generateInstanceId } from '../lib/chat-sync';
import { getShownErase } from '../lib/roadmap-data';
import { useChatBusy } from './useChatBusy';
import type { Undeleted } from '../components/ChatThreadList';
import { useOffline } from './useOffline';
import { useUnfinished } from '../lib/unfinished';
import { createChatStore, joinChats } from './chatStore';
import { LOAD_TIMEOUT_MS, readThread } from './chatReads';
import { cutText } from '@roadmap/health-core/chat-history';
import { timeoutDeadline } from '@roadmap/health-core/transfer-deadline';
import { busy, CUT_NOTICE, initialChatState, isLocalSender, MAX_CHARS, repliesLeft, showsPending, withSaves, type ChatEvent, type Effect } from '@roadmap/health-core/chat-turn';
import type { ChatContextPayload } from '@roadmap/health-core/chat-context';
import type { ProposedEdit } from '@roadmap/health-core/chat-edits';
import type { ChatEditRefusal } from '@roadmap/health-core/chat-edit-refusals';
import { confirmSubscriptionChange, type SubscriptionCard, type SubscriptionResult } from '../lib/subscription-card';

export { MAX_CHARS };

export interface SubscriptionCardState {
  card: SubscriptionCard;
  phase: 'idle' | 'sending' | 'closed';
  /** The last outcome; 'busy' leaves the card open to try again. */
  result?: SubscriptionResult;
  dismissed?: boolean;
}

export interface ChatPrefetchData {
  conversations: ChatConversation[];
  messages: ChatMessage[];
  activeConversationId: string | null;
}

export type ChatContextSource = () => ChatContextPayload | null;

interface UseChatStateOptions {
  isLoggedIn: boolean;
  guestInputs?: ChatContextSource;
  prefetchedData?: ChatPrefetchData | null;
  onRemoteConversationSelected?: () => void;
  onProposeEdit?: ChatEditTarget;
  // Blog post open in site chat. Other chats have none.
  articleHandle?: string | null;
}

export interface ChatEditTarget {
  ask: () => string;
  /** `asked`: the erase the question was asked under, so edits never land on an erased record.
   *  `stayed`: the chat asked from is still shown. `refusals`: unreadable parts, their edits left out. */
  take: (edits: ProposedEdit[], asked: string, stayed: boolean, refusals?: ChatEditRefusal[]) => void;
  leave: () => void;
}

const NO_PENDING: ChatPending = { thinking: '', text: '', status: '', sources: [] };
const SEND_FAILED = 'Something went wrong. Please try again.';

/** Safari sends the IME-committing Enter after composition ends with keyCode 229. */
export function sendsOnEnter(e: React.KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

export function useChatState({ isLoggedIn, guestInputs, prefetchedData, onRemoteConversationSelected, onProposeEdit, articleHandle }: UseChatStateOptions) {
  const [instanceId] = useState(generateInstanceId);
  // cut means input exceeded MAX_CHARS. Keep the notice until the next edit.
  const [{ text: inputText, cut }, setDraft] = useState({ text: '', cut: false });
  // Thinking summaries and sources stay in this session. Never persist, sync or send them.
  const [approachById, setApproachById] = useState<Record<string, ChatApproach>>({});
  // This tab only: never persisted, synced, or sent anywhere except confirm.
  const [cardsById, setCardsById] = useState<Record<string, SubscriptionCardState>>({});
  const [undeleted, setUndeleted] = useState<Undeleted>({});
  const isOffline = useOffline();

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  // Restore a failed question only into an empty box, even before the next render.
  const inputTextRef = useRef(inputText);
  const showDraft = useCallback((text: string, cut: boolean) => {
    inputTextRef.current = text;
    setDraft({ text, cut });
  }, []);

  // Several tool tabs can announce the same erase. Clear each draft only once.
  const lastErase = useRef({ erase: '', ts: -1 });
  const clearDraft = useCallback((erase: string, ts: number) => {
    if (erase === lastErase.current.erase || ts < lastErase.current.ts) return;
    lastErase.current = { erase, ts };
    postInputSync(instanceId, null);
    showDraft('', false);
  }, [instanceId, showDraft]);

  const { othersBusy, othersReplyIn, othersBusyNow, ownEnded, onRemote } = useChatBusy();
  // Updated in useLayoutEffect so effects never read props from an uncommitted render.
  const latest = useRef({ guestInputs, onProposeEdit, onRemoteConversationSelected, ownEnded, articleHandle });
  useLayoutEffect(() => { latest.current = { guestInputs, onProposeEdit, onRemoteConversationSelected, ownEnded, articleHandle }; });

  const streamRef = useRef({ deltas: [] as ChatEvent[], frame: 0 });
  const [reads] = useState(() => new Set<() => void>());

  const [store] = useState(() => createChatStore(
    initialChatState({
      erase: getShownErase(), moving: 'none',
      ...(prefetchedData ? { conversations: prefetchedData.conversations } : {}),
      ...(prefetchedData?.activeConversationId ? { opened: { id: prefetchedData.activeConversationId, messages: prefetchedData.messages } } : {}),
    }),
    // The first render's runner must read changing props through latest.
    (effect) => run(effect),
  ));
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useUnfinished(() => inputText.trim() !== '' || chat.turn.phase !== 'idle');
  const messages: ChatMessage[] = useMemo(() => withSaves(chat.messages, chat.saves), [chat.messages, chat.saves]);
  useLayoutEffect(() => joinChats(store), [store]);
  useEffect(() => () => { reads.forEach((stop) => stop()); cancelAnimationFrame(streamRef.current.frame); }, [reads]);

  // `isLoading` includes other tabs' sends for older bundles so a post never clears their wait.
  // `sending` excludes thread loads. `loaded` means no thread load is pending or failed.
  const postState = () => {
    const s = store.getSnapshot();
    const sending = s.turn.phase !== 'idle';
    postSync({ instanceId, type: 'state', ts: Date.now(), payload: {
      conversations: s.conversations, activeConversationId: s.shown.id, messages: s.messages,
      isLoading: sending || othersBusyNow(), sending, loaded: s.load.phase === 'none', error: s.error,
      // Other tabs use asked and shown to place reply dots. An erased turn gets none.
      ...(s.turn.phase === 'sending' || s.turn.phase === 'streaming' ? { asked: s.turn.asked.key } : {}), shown: s.shown.key,
    } });
  };

  const flushDeltas = () => {
    const stream = streamRef.current;
    cancelAnimationFrame(stream.frame);
    stream.frame = 0;
    const deltas = stream.deltas.splice(0);
    deltas.forEach((delta) => void store.dispatch(delta));
  };

  // Read the current plan at send time, even for signed-in users.
  // The server has no saved plan to supply missing context.
  const request = async ({ turn, question, convId, history, replyId }: Extract<Effect, { type: 'request' }>) => {
    const onDelta = (delta: ChatDelta) => {
      const stream = streamRef.current;
      stream.deltas.push({ type: 'delta', turn, delta });
      if (!stream.frame) stream.frame = requestAnimationFrame(flushDeltas);
    };
    const p = latest.current;
    const { result, error, saved } = await (async () => sendMessage(question, convId, p.guestInputs?.() ?? null, history, onDelta, Boolean(p.onProposeEdit), replyId,
      (r) => repliesLeft(store.getSnapshot(), turn, r), p.articleHandle ?? null))()
      .catch(() => {
        // A fixed message: the thrown error can quote the saved plan, which holds health values.
        Sentry.captureMessage('Chat context read failed', { tags: { feature: 'chat' } });
        return { result: null, error: { error: SEND_FAILED }, saved: undefined };
      });
    flushDeltas(); // flush before `done` so the saved approach includes all streamed deltas
    if (result && !error) {
      // Attach the history save after dispatching done, before awaiting its effects.
      // Apply save results in settlement order.
      const landed = store.dispatch({ type: 'done', turn, result, now: new Date().toISOString() });
      void saved?.then((changes) => store.dispatch({ type: 'history-settled', changes }));
      await landed;
    } else await store.dispatch({ type: 'failed', turn, message: error?.error ?? SEND_FAILED, boxEmpty: !inputTextRef.current });
  };

  const readList = async (read: number) => {
    const limit = timeoutDeadline(LOAD_TIMEOUT_MS);
    const result = await listConversations(limit.signal);
    limit.clear();
    await store.dispatch({ type: 'list-landed', read, conversations: result?.conversations ?? null });
  };

  // Keep the opening id on every result so the store can drop stale reads.
  const readTurns = async (opening: number, id: string) => {
    const turns = await readThread(store, opening, id, reads);
    if (turns === 'gone') await store.dispatch({ type: 'load-landed', opening, id, turns: null });
    else if (turns === 'failed') await store.dispatch({ type: 'load-failed', opening, id });
    else await store.dispatch({ type: 'load-landed', opening, id, turns });
  };

  const setCards = useCallback((next: Record<string, SubscriptionCardState>) => { cardsRef.current = next; setCardsById(next); }, []);

  const writeDraft = useCallback((text: string, cut: boolean) => {
    showDraft(text, cut);
    postInputSync(instanceId, { text, cut, erase: store.getSnapshot().erase.shown });
  }, [instanceId, showDraft, store]);

  function run(effect: Effect): Promise<void> | void {
    const p = latest.current;
    switch (effect.type) {
      case 'request': return request(effect);
      case 'read-list': return readList(effect.read);
      case 'read-turns': return readTurns(effect.opening, effect.id);
      case 'take-edits': return p.onProposeEdit?.take(effect.edits, effect.erase, effect.stayed, effect.refusals);
      case 'edits-ask': p.onProposeEdit?.ask(); return;
      case 'edits-leave': return p.onProposeEdit?.leave();
      case 'set-input': return writeDraft(effect.text, false);
      case 'focus-input': return inputRef.current?.focus();
      case 'keep-approach': return setApproachById((prev) => ({ ...prev, [effect.id]: effect.approach }));
      case 'add-card': return setCards({ ...cardsRef.current, [effect.id]: { card: effect.card as SubscriptionCard, phase: 'idle' } });
      case 'clear-extras':
        clearDraft(store.getSnapshot().erase.shown, Date.now());
        setApproachById({});
        return setCards({});
      case 'remote-selected': return p.onRemoteConversationSelected?.();
      case 'post-state': return postState();
      case 'post-new': return postSync({ instanceId, type: 'thread-new', payload: {}, ts: Date.now() });
      case 'post-deleted': return postSync({ instanceId, type: 'thread-deleted', payload: { id: effect.id }, ts: Date.now() });
      case 'own-ended': return p.ownEnded();
    }
  }

  useEffect(() => subscribeSync((msg) => {
    if (msg.instanceId === instanceId) return;
    if (msg.type === 'draft-erased') return clearDraft(msg.payload.erase, msg.ts);
    if (msg.type === 'input') {
      const { text, cut, erase } = msg.payload;
      // Storefronts have no erase identity and older bundles omit it.
      // Never overwrite a focused draft with another tab's input.
      const shown = store.getSnapshot().erase.shown;
      if (document.activeElement !== inputRef.current && msg.ts > lastErase.current.ts
        && (!erase || !shown || erase === shown)
        && typeof text === 'string' && text.length <= MAX_CHARS) showDraft(text, Boolean(cut));
      return;
    }
    if (msg.type === 'state') {
      void store.dispatch({ type: 'mirror-state', payload: msg.payload });
      const { sending, isLoading: shows, asked, shown } = msg.payload;
      onRemote(msg.instanceId, { sending, shows, asked, shown }, store.getSnapshot().shown.key);
      return;
    }
    if (msg.type === 'thread-new') void store.dispatch({ type: 'mirror-new' });
    else if (msg.type === 'thread-deleted') void store.dispatch({ type: 'thread-gone', id: msg.payload.id, tell: false });
  }), [instanceId, store, onRemote, showDraft, clearDraft]);

  const loadConversationsIfNeeded = useCallback(() => store.dispatch({ type: 'list-wanted', guest: !isLoggedIn }), [isLoggedIn, store]);

  const selectConversation = useCallback((id: string) => store.dispatch({ type: 'open-thread', id }), [store]);
  const retryLoad = useCallback(() => {
    const { load } = store.getSnapshot();
    if (load.phase === 'failed') void store.dispatch({ type: 'open-thread', id: load.id });
  }, [store]);
  const startNewChat = useCallback(() => { void store.dispatch({ type: 'new-chat' }); }, [store]);

  const handleSend = useCallback(() => store.dispatch({
    type: 'send', text: inputTextRef.current, online: !isOffline, othersBusy: othersBusyNow(),
    now: new Date().toISOString(), nonce: crypto.randomUUID(),
  }), [store, isOffline, othersBusyNow]);

  const handleDelete = useCallback(async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const mark = (why?: Undeleted[string]) => setUndeleted((all) => (all[id] === why ? all : { ...all, [id]: why }));
    mark();
    const mayBeGone = undeleted[id] === 'failed';
    const timer = setTimeout(mark, LOAD_TIMEOUT_MS, 'failed');
    const outcome = await deleteConversation(id).catch(() => 'failed' as const);
    clearTimeout(timer);
    if (outcome !== 'deleted') return mark(mayBeGone ? 'failed' : outcome);
    await store.dispatch({ type: 'thread-gone', id, tell: true });
  }, [store, undeleted]);

  const cardsRef = useRef(cardsById);
  useEffect(() => { cardsRef.current = cardsById; }, [cardsById]);
  const confirmSubscription = useCallback(async (messageId: string) => {
    const entry = cardsRef.current[messageId];
    // Claim synchronously so a double click confirms only once.
    if (!entry || entry.phase !== 'idle') return;
    setCards({ ...cardsRef.current, [messageId]: { ...entry, phase: 'sending' } });
    const result = await confirmSubscriptionChange(entry.card);
    setCards({ ...cardsRef.current, [messageId]: { ...entry, result, phase: result.code === 'busy' ? 'idle' : 'closed' } });
  }, [setCards]);

  const dismissSubscription = useCallback((messageId: string) => {
    const entry = cardsRef.current[messageId];
    if (entry?.phase === 'idle') setCards({ ...cardsRef.current, [messageId]: { card: entry.card, phase: 'closed', dismissed: true } });
  }, [setCards]);

  const handleInputChange = useCallback((text: string) => {
    writeDraft(cutText(text, MAX_CHARS), text.length > MAX_CHARS);
  }, [writeDraft]);

  return {
    state: {
      conversations: chat.conversations,
      activeConversationId: chat.shown.id,
      messages,
      inputText,
      isLoading: busy(chat, othersBusy),
      replying: isLocalSender(chat) || othersReplyIn(chat.shown.key),
      isLocalSender: isLocalSender(chat),
      load: chat.load.phase,
      list: chat.list.phase,
      undeleted,
      // This tab's send still locks the box after an erase or a switch to another chat.
      wait: chat.turn.phase === 'orphaned' ? 'orphaned' as const : chat.turn.phase !== 'idle' && chat.turn.asked.key !== chat.shown.key ? 'other-chat' as const : null,
      error: cut ? CUT_NOTICE : chat.error,
      pending: showsPending(chat) ?? NO_PENDING,
      approachById,
      cardsById,
      isOffline,
    },
    actions: {
      confirmSubscription,
      dismissSubscription,
      handleInputChange,
      selectConversation,
      retryLoad,
      startNewChat,
      handleSend,
      handleDelete,
      loadConversationsIfNeeded,
    },
    refs: { inputRef, messagesContainerRef },
  };
}
