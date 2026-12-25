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
  onClose?: () => void;
  guestInputs?: ChatContextSource;
  prefetchedData?: ChatPrefetchData | null;
  onProposeEdit?: ChatEditTarget;
  // Muted means general wording before onboarding is done.
  muted?: boolean;
  // Only the site chat is given a store. No store means `doctor`.
  surface?: ChatSurface;
  articleHandle?: string | null;
}

function hasChatDraft(message: string, keyField: HTMLInputElement | null) {
  return message !== '' || !!keyField?.value;
}

function dismissesChat(e: React.KeyboardEvent, hasDraft: () => boolean) {
  return e.key === 'Escape' && !e.nativeEvent.isComposing && e.keyCode !== 229 && !hasDraft();
}

// Focus the title to avoid opening a phone's keyboard.
// After a width change, taking focus without an Open chat button could save a grid draft.
function useChatDialog(onClose: (() => void) | undefined, hasDraft: () => boolean) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [replacesButton] = useState(() => !!document.querySelector('.chat-fab'));
  useEffect(() => { if (replacesButton) titleRef.current?.focus(); }, [replacesButton]);
  const close = () => {
    onClose?.();
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.chat-fab')?.focus());
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (dismissesChat(e, hasDraft)) close();
  };
  return { titleRef, close, onKeyDown };
}

type ChatPanelMode = { kind: 'conversation' } | { kind: 'history' };

export function transition(state: ChatPanelMode, event: 'history' | 'back' | 'select' | 'new'): ChatPanelMode {
  const kind = event === 'history' ? 'history' : 'conversation';
  return state.kind === kind ? state : { kind };
}

export function ChatSection({
  isLoggedIn, onClose, guestInputs, prefetchedData, onProposeEdit, muted, surface, articleHandle,
}: ChatSectionProps) {
  const [mode, send] = useReducer(transition, { kind: 'conversation' });
  // The gate is null on the Shopify widget.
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
  const dialog = useChatDialog(onClose,
    // The message can outlive its textbox (History); the key lives in the mounted gate.
    () => hasChatDraft(state.inputText, keyInputRef.current));

  useEffect(() => {
    trackProductEvent('chat_opened');
    actions.loadConversationsIfNeeded();
  }, [actions.loadConversationsIfNeeded]);

  const follow = useFollowLatest(messagesContainerRef, state.activeConversationId, state.messages, [state.pending]);

  const handleSelectConversation = useCallback((id: string) => {
    actions.selectConversation(id);
    send('select');
  }, [actions.selectConversation]);

  const handleStartNewChat = useCallback(() => {
    actions.startNewChat();
    send('new');
  }, [actions.startNewChat]);

  return (
    <div className="chat-section chat-expanded no-print" role="dialog" aria-label={copy.label} data-clarity-mask="true" onKeyDown={dialog.onKeyDown}>
      <div className="chat-header">
        <button className="chat-threads-btn" onClick={() => send(mode.kind === 'history' ? 'back' : 'history')}>
          {mode.kind === 'history' ? 'Back' : 'History'}
        </button>
        <ChatHeaderTitle title={copy.title} subtitle={muted ? MUTED_CHAT.subtitle : copy.subtitle} titleRef={dialog.titleRef} />
        <button className="chat-close-btn" aria-label="Close chat" onClick={dialog.close}>✕</button>
      </div>

      <div className="chat-body">
        {mode.kind === 'history' && (
          <ChatThreadList
            conversations={state.conversations}
            list={state.list}
            undeleted={state.undeleted}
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
