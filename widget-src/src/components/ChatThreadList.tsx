import React, { Fragment, useId } from 'react';
import type { ChatConversation } from '../lib/chat-api';
import type { List } from '@roadmap/health-core/chat-turn';
import { opensRow } from '../lib/opens-row';

export const HISTORY_UNAVAILABLE = 'Chat history unavailable';
// A lost answer can follow a delete that worked, so never say it was not deleted.
const CHAT_MAYBE_KEPT = 'This chat may not have been deleted. Please try again.';

interface ChatThreadListProps {
  conversations: ChatConversation[];
  list: List['phase'];
  undeleted?: string[];
  activeConversationId: string | null;
  className: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string, e: React.MouseEvent) => void;
}

export function ChatThreadList({ conversations, list, undeleted, activeConversationId, className, onSelect, onNew, onDelete }: ChatThreadListProps) {
  // A thread's title is the person's text. Never copy it into an attribute.
  const id = useId();
  return (
    <div className={className}>
      <span id={`${id}delete`} hidden>Delete conversation</span>
      <button className="chat-new-btn" onClick={onNew}>+ New Chat</button>
      {list === 'failed' ? <div className="chat-thread-empty" role="status">{HISTORY_UNAVAILABLE}</div> : conversations.map((conv, i) => { const title = conv.title || 'Untitled'; return (
        <Fragment key={conv.id}>
        <div
          className={`chat-thread-item ${conv.id === activeConversationId ? 'active' : ''}`}
          onClick={() => onSelect(conv.id)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (opensRow(e)) { e.preventDefault(); onSelect(conv.id); } }}
        >
          <span id={`${id}${i}`} className="chat-thread-title">{title}</span>
          <button
            className="chat-thread-delete"
            onClick={(e) => onDelete(conv.id, e)}
            title="Delete conversation"
            aria-labelledby={`${id}delete ${id}${i}`}
          >✕</button>
        </div>
        {undeleted?.includes(conv.id) && <div className="chat-error" role="alert">{CHAT_MAYBE_KEPT}</div>}
        </Fragment>
      ); })}
      {list !== 'failed' && conversations.length === 0 && (
        <div className="chat-thread-empty">No conversations yet</div>
      )}
    </div>
  );
}
