import React, { Fragment, useId } from 'react';
import type { ChatConversation } from '../lib/chat-api';
import type { List } from '@roadmap/health-core/chat-turn';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { opensRow } from '../lib/opens-row';

export const HISTORY_UNAVAILABLE = 'Chat history unavailable';
// A lost answer can follow a delete that worked, so never say it was not deleted.
const NOT_DELETED = {
  failed: 'This chat may not have been deleted. Please try again.',
  elsewhere: 'This chat could not be deleted from this connection. Its text is removed automatically within 30 days.',
};
export const COPY_KEPT = 'We may keep a copy of a health question, with personal details removed.';
/** Why a chat is still in the list after Delete, by its id. */
export type Undeleted = Record<string, keyof typeof NOT_DELETED | undefined>;

interface ChatThreadListProps {
  conversations: ChatConversation[];
  list: List['phase'];
  undeleted?: Undeleted;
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
      {list === 'failed' ? <div className="chat-thread-empty" role="status">{HISTORY_UNAVAILABLE}</div> : conversations.map((conv, i) => { const title = conv.title || 'Untitled', why = undeleted?.[conv.id]; return (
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
        {why && <div className="chat-error" role="alert">{NOT_DELETED[why]}</div>}
        </Fragment>
      ); })}
      {list !== 'failed' && conversations.length === 0 && (
        <div className="chat-thread-empty">No conversations yet</div>
      )}
      {SHOPIFY_SURFACE && list !== 'failed' && conversations.length > 0 && <div className="chat-thread-empty">{COPY_KEPT}</div>}
    </div>
  );
}
