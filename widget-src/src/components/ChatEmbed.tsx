import React, { useState, useEffect, useRef, useCallback, useReducer } from 'react';
import { getChatGate } from '../lib/chat-api';
import { trackProductEvent } from '../lib/server-api';
import { observeVisibility } from '../lib/observe-visibility';
import { useChatState, type ChatContextSource, type ChatEditTarget } from '../hooks/useChatState';
import { useFollowLatest } from '../hooks/useFollowLatest';
import { ChatKeyGate } from './ChatKeyGate';
import { ChatMessageList, ChatComposer } from './ChatPanel';
import { ChatThreadList } from './ChatThreadList';
import { MUTED_CHAT } from './chat-muted';
import { ColumnHeader } from './ColumnHeader';
import { ChatHeaderTitle } from './ChatHeaderTitle';
import { chatCopy } from './chat-copy';
import type { ChatSurface } from '../lib/host-page';

interface ChatEmbedProps {
  isLoggedIn: boolean;
  guestInputs?: ChatContextSource;
  muted?: boolean;
  onProposeEdit?: ChatEditTarget;
  /** Measured by hooks/useTabs on phone tab switches to size the card from its top. */
  cardRef?: React.RefObject<HTMLDivElement>;
  /** The store this chat speaks for. Omission means `doctor`. */
  surface?: ChatSurface;
}

export function ChatEmbed({ isLoggedIn, guestInputs, muted, onProposeEdit, cardRef, surface }: ChatEmbedProps) {
  const [, refreshGate] = useReducer((x: number) => x + 1, 0);
  // The standalone build can require a key. The Shopify widget has no gate.
  const gate = getChatGate();
  const copy = chatCopy(surface);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const chat = useChatState({
    isLoggedIn, guestInputs,
    onRemoteConversationSelected: closeDrawer,
    onProposeEdit,
  });
  const { state, actions, refs: { messagesContainerRef } } = chat;

  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return observeVisibility(root, visible => {
      if (!visible) return;
      // Count panel views separately from the pop-up's chat_opened, once per tab session.
      trackProductEvent('chat_panel_shown');
      actions.loadConversationsIfNeeded();
    }, { threshold: 0.1 });
  }, [actions.loadConversationsIfNeeded]);

  const follow = useFollowLatest(messagesContainerRef, state.activeConversationId, state.messages, [state.pending]);

  const handleSelectConversation = useCallback((id: string) => {
    actions.selectConversation(id);
    setDrawerOpen(false);
  }, [actions.selectConversation]);

  const handleStartNewChat = useCallback(() => {
    actions.startNewChat();
    setDrawerOpen(false);
  }, [actions.startNewChat]);

  const threadList = (
    <ChatThreadList
      conversations={state.conversations}
      list={state.list}
      undeleted={state.undeleted}
      activeConversationId={state.activeConversationId}
      className="chat-embed-thread-list"
      onSelect={handleSelectConversation}
      onNew={handleStartNewChat}
      onDelete={actions.handleDelete}
    />
  );

  return (
    <div className="chat-embed-root no-print" data-clarity-mask="true" ref={rootRef}>
      <ColumnHeader title={copy.heading} muted={muted} />
      <div ref={cardRef} className="chat-embed" role="region" aria-label={copy.label}>

      {drawerOpen && (
        <div className="chat-embed-drawer-overlay" onClick={() => setDrawerOpen(false)} />
      )}

      <div className={`chat-embed-drawer ${drawerOpen ? 'chat-embed-drawer--open' : ''}`}>
        <div className="chat-embed-drawer-header">
          <span className="chat-embed-drawer-title">Conversations</span>
          <button className="chat-close-btn" aria-label="Close conversations" onClick={() => setDrawerOpen(false)}>✕</button>
        </div>
        {threadList}
      </div>

      <div className="chat-embed-main">
        <div className="chat-embed-main-header">
          <button
            className="chat-embed-threads-btn"
            onClick={() => setDrawerOpen(true)}
            aria-label="Show conversations"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
              <path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
            </svg>
            History
          </button>
          <ChatHeaderTitle title={copy.title} subtitle={muted ? MUTED_CHAT.subtitle : copy.subtitle} />
        </div>

        {gate?.needsKey ? (
          <ChatKeyGate gate={gate} onConnected={refreshGate} />
        ) : (
        <>
        <ChatMessageList
          chat={chat}
          className="chat-messages chat-embed-messages"
          emptyText={muted ? MUTED_CHAT.empty : copy.empty}
          onNew={handleStartNewChat}
          follow={follow}
        />
        <ChatComposer chat={chat} className="chat-input-bar chat-embed-input-bar" gate={gate} onGateChange={refreshGate} />
        </>
        )}
      </div>
      </div>
    </div>
  );
}
