import React, { useState, useEffect, useCallback, useReducer, useRef } from 'react';
import { trackProductEvent } from '../lib/server-api';
import { getChatGate } from '../lib/chat-api';
import { ChatKeyGate } from './ChatKeyGate';
import { useChatState, type ChatContextSource, type ChatEditTarget } from '../hooks/useChatState';
import { useFollowLatest } from '../hooks/useFollowLatest';
import { ChatMessageList, ChatComposer } from './ChatPanel';
import { ChatThreadList } from './ChatThreadList';
import { ChatHeaderTitle } from './ChatHeaderTitle';
import { MUTED_CHAT } from './chat-muted';
import { chatCopy } from './chat-copy';
import type { ChatSurface } from '../lib/host-page';

export type { ChatPrefetchData } from '../hooks/useChatState';
import type { ChatPrefetchData } from '../hooks/useChatState';

interface ChatSectionProps {
  isLoggedIn: boolean;
  inline?: boolean;
  onClose?: () => void;
  guestInputs?: ChatContextSource;
  prefetchedData?: ChatPrefetchData | null;
  onProposeEdit?: ChatEditTarget;
  /** Before the onboarding is done: the general wording, as ChatEmbed's. */
  muted?: boolean;
  /** The store this chat speaks for (US-15 AC12); none is `doctor`. Only the site chat is given one. */
  surface?: ChatSurface;
  /** US-50 AC14: the blog post the site chat is open on. */
  articleHandle?: string | null;
}

function hasChatDraft(message: string, keyField: HTMLInputElement | null) {
  return message !== '' || !!keyField?.value;
}

function dismissesChat(e: React.KeyboardEvent, hasDraft: () => boolean) {
  return e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229 && !hasDraft();
}

/**
 * US-15 AC12a: the pop-up chat as a dialog. Its title takes the focus on opening, not the message
 * box, so that opening does not call up a phone's keyboard. Escape inside it closes it unless there
 * is unsent message text, an unsaved key, or an IME composition (both forms of AC26a). Closing gives
 * focus to the "Open chat" button that comes back: both surfaces class it `chat-fab`, found on the next frame.
 * A panel drawn with no such button on the page was brought back by the page, not opened by a press
 * (the tool page, after a width change): it takes no focus, so a draft typed in a grid is not saved (US-03 AC5).
 */
function useChatDialog(inline: boolean | undefined, onClose: (() => void) | undefined, hasDraft: () => boolean) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [replacesButton] = useState(() => !!document.querySelector('.chat-fab'));
  useEffect(() => { if (!inline && replacesButton) titleRef.current?.focus(); }, [inline, replacesButton]);
  const close = () => {
    onClose?.();
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.chat-fab')?.focus());
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!inline && dismissesChat(e, hasDraft)) close();
  };
  return { titleRef, close, onKeyDown };
}

type ChatPanelMode = { kind: 'conversation' } | { kind: 'history' };

export function transition(state: ChatPanelMode, event: 'history' | 'back' | 'select' | 'new'): ChatPanelMode {
  const kind = event === 'history' ? 'history' : 'conversation';
  return state.kind === kind ? state : { kind };
}

// Both bubbles mount the panel on open and unmount it on close.
export function ChatSection({
  isLoggedIn, inline, onClose, guestInputs, prefetchedData, onProposeEdit, muted, surface, articleHandle,
}: ChatSectionProps) {
  const [mode, send] = useReducer(transition, { kind: 'conversation' });
  // BYOK gate (standalone build only — null on the Shopify widget).
  const [, refreshGate] = useReducer((x: number) => x + 1, 0);
  const gate = getChatGate();
  const copy = chatCopy(surface);

  const chat = useChatState({
    isLoggedIn, guestInputs, prefetchedData,
    onRemoteConversationSelected: () => send('select'),
    onProposeEdit, articleHandle,
  });
  const { state, actions, refs: { messagesContainerRef } } = chat;
  const keyInputRef = useRef<HTMLInputElement>(null);
  const dialog = useChatDialog(inline, onClose,
    // The message can outlive its textbox (History); the key lives in the mounted gate.
    () => hasChatDraft(state.inputText, keyInputRef.current));

  useEffect(() => {
    trackProductEvent('chat_opened');
    actions.loadConversationsIfNeeded();
  }, [actions.loadConversationsIfNeeded]);

  // Follow a new message or any pending-reply change while the reader is at the latest one
  const follow = useFollowLatest(messagesContainerRef, state.activeConversationId, state.messages, [state.pending]);

  const handleSelectConversation = useCallback((id: string) => {
    actions.selectConversation(id);
    send('select');
  }, [actions.selectConversation]);

  // A new chat shows the empty chat and its input, as opening a thread does (US-15 AC46a).
  const handleStartNewChat = useCallback(() => {
    actions.startNewChat();
    send('new');
  }, [actions.startNewChat]);

  return (
    <div className={`chat-section chat-expanded${inline ? ' chat-expanded--inline' : ''} no-print`} role="dialog" aria-label={copy.label} data-clarity-mask="true" onKeyDown={dialog.onKeyDown}>
      <div className="chat-header">
        <button className="chat-threads-btn" onClick={() => send(mode.kind === 'history' ? 'back' : 'history')}>
          {mode.kind === 'history' ? 'Back' : 'History'}
        </button>
        <ChatHeaderTitle title={copy.title} subtitle={muted ? MUTED_CHAT.subtitle : copy.subtitle} titleRef={dialog.titleRef} />
        {!inline && (
          <button className="chat-close-btn" aria-label="Close chat" onClick={dialog.close}>✕</button>
        )}
      </div>

      <div className="chat-body">
        {mode.kind === 'history' && (
          <ChatThreadList
            conversations={state.conversations}
            list={state.list}
            activeConversationId={state.activeConversationId}
            className="chat-thread-list"
            onSelect={handleSelectConversation}
            onNew={handleStartNewChat}
            onDelete={actions.handleDelete}
          />
        )}

        {mode.kind === 'conversation' && gate?.needsKey && (
          <ChatKeyGate gate={gate} onConnected={refreshGate} inputRef={keyInputRef} />
        )}
        {mode.kind === 'conversation' && !gate?.needsKey && (
          <ChatMessageList chat={chat} className="chat-messages" emptyText={muted ? MUTED_CHAT.empty : copy.empty} onNew={handleStartNewChat} follow={follow} />
        )}
      </div>

      {mode.kind === 'conversation' && !gate?.needsKey && (
        <ChatComposer chat={chat} className="chat-input-bar" gate={gate} onGateChange={refreshGate} />
      )}
    </div>
  );
}
