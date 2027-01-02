import React, { useCallback } from 'react';
import { MAX_CHARS, sendsOnEnter, type useChatState } from '../hooks/useChatState';
import type { ChatGate } from '../lib/chat-api';
import { ChatMessageBubble } from './ChatMessageBubble';
import { SubscriptionChangeCard } from './SubscriptionChangeCard';
import { ChatPendingReply } from './ChatPendingReply';
import { ChatLoadLine } from './ChatLoadLine';

type Chat = ReturnType<typeof useChatState>;

// `follow` lives in the surface so scroll state outlives a History round trip.
export function ChatMessageList({ chat: { state, actions, refs }, className, emptyText, onNew, follow }: {
  chat: Chat; className: string; emptyText: string; onNew: () => void;
  follow: { showScrollBtn: boolean; onScroll: () => void };
}) {
  const { messagesContainerRef } = refs;
  return (
    <div className={className} ref={messagesContainerRef} onScroll={follow.onScroll}>
      {state.messages.length === 0 && !state.replying && state.load === 'none' && !state.wait && (
        <div className="chat-empty">
          <p>{emptyText}</p>
        </div>
      )}
      {state.messages.map(msg => (
        <React.Fragment key={msg.id}>
          <ChatMessageBubble msg={msg} approach={state.approachById[msg.id]} />
          {state.cardsById?.[msg.id] && (
            <SubscriptionChangeCard
              entry={state.cardsById[msg.id]}
              onConfirm={() => actions.confirmSubscription(msg.id)}
              onDismiss={() => actions.dismissSubscription(msg.id)}
            />
          )}
        </React.Fragment>
      ))}
      <ChatLoadLine load={state.load} wait={state.wait} onRetry={actions.retryLoad} onNew={onNew} />
      {state.replying && (
        <ChatPendingReply isLocalSender={state.isLocalSender} pending={state.pending} />
      )}
      {state.error && <div className="chat-error" role="alert">{state.error}</div>}
      {follow.showScrollBtn && (
        <button
          className="chat-scroll-btn"
          aria-label="Jump to latest"
          onClick={() => { const el = messagesContainerRef.current; if (el) el.scrollTop = el.scrollHeight; }}
        >↓</button>
      )}
    </div>
  );
}

// The box's name in every state, and the placeholder of an empty chat.
const ASK = 'Ask a question';

// `gate` is the BYOK gate on Pages and null on Shopify.
// `onGateChange` must re-render the surface after the key is cleared.
export function ChatComposer({ chat: { state, actions, refs }, className, gate, onGateChange }: {
  chat: Chat; className: string; gate: ChatGate | null; onGateChange: () => void;
}) {
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (sendsOnEnter(e)) {
      e.preventDefault();
      actions.handleSend();
    }
  }, [actions.handleSend]);
  return (
    <div className={className}>
      {state.isOffline && <div className="chat-offline">You're offline</div>}
      <div className="chat-input-shell">
        <textarea
          ref={refs.inputRef}
          className="chat-input"
          value={state.inputText}
          onChange={e => actions.handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label={ASK}
          placeholder={state.messages.length === 0 ? ASK : 'Ask a follow-up…'}
          disabled={state.isLoading}
          rows={1}
        />
        <button
          className="chat-send-btn"
          onClick={actions.handleSend}
          disabled={state.isLoading || !state.inputText.trim()}
          aria-label="Send"
        >↑</button>
      </div>
      <div className="chat-input-meta">
        <span className="chat-doctor-note">Always discuss with your doctor</span>
        {gate && (
          <button
            type="button"
            className="chat-key-disconnect"
            onClick={() => { gate.clearKey(); onGateChange(); }}
          >
            Disconnect AI key
          </button>
        )}
        <span className="chat-char-count">{state.inputText.length}/{MAX_CHARS}</span>
      </div>
    </div>
  );
}
