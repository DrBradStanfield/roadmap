import React, { Fragment, useEffect, useId, useRef, useState } from 'react';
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

interface ThreadRowProps {
  title: string;
  active: boolean;
  id: string;
  deleteId: string;
  onSelect: () => void;
  onDelete: (e: React.MouseEvent) => void;
}

// The row holds its own question, so a row that is not drawn cannot.
function ThreadRow({ title, active, id, deleteId, onSelect, onDelete }: ThreadRowProps) {
  const [asks, setAsks] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // A finger on empty ground may send no mouse event, and then no blur.
  useEffect(() => {
    if (!asks) return;
    const leave = (e: Event) => { if (!button.current?.contains(e.target as Node)) setAsks(false); };
    document.addEventListener('pointerdown', leave, true);
    return () => document.removeEventListener('pointerdown', leave, true);
  }, [asks]);
  return (
    <>
      <span id={`${id}confirm`} className="chat-delete-asks" aria-live="polite">{asks && 'Confirm Delete'}</span>
      <div
        className={`chat-thread-item ${active ? 'active' : ''}`}
        onClick={onSelect}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (opensRow(e)) { e.preventDefault(); onSelect(); } }}
      >
        <span id={id} className="chat-thread-title">{title}</span>
        <button
          ref={button}
          className={`chat-thread-delete${asks ? ' chat-thread-delete--confirm' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            if (asks && e.detail > 1) return; // The rest of a double-click is not an answer.
            // Safari does not focus a clicked button, and only a focused one can be left.
            e.currentTarget.focus({ preventScroll: true });
            setAsks(!asks);
            if (asks) onDelete(e);
          }}
          onMouseDown={(e) => { if (asks) e.preventDefault(); }}
          onBlur={() => setAsks(false)}
          onKeyDown={(e) => {
            if (asks && e.key === 'Escape') { e.stopPropagation(); setAsks(false); }
            if (asks && e.key === 'Enter' && e.repeat) e.preventDefault(); // Nor is Enter held down.
          }}
          title="Delete conversation"
          aria-labelledby={`${asks ? `${id}confirm` : deleteId} ${id}`}
        >{asks ? 'Confirm Delete' : '✕'}</button>
      </div>
    </>
  );
}

export function ChatThreadList({ conversations, list, undeleted, activeConversationId, className, onSelect, onNew, onDelete }: ChatThreadListProps) {
  // A thread's title is the person's text. Never copy it into an attribute.
  const id = useId();
  return (
    <div className={className}>
      <span id={`${id}delete`} hidden>Delete conversation</span>
      <button className="chat-new-btn" onClick={onNew}>+ New Chat</button>
      {list === 'failed' ? <div className="chat-thread-empty" role="status">{HISTORY_UNAVAILABLE}</div> : conversations.map((conv, i) => { const why = undeleted?.[conv.id]; return (
        <Fragment key={conv.id}>
        <ThreadRow title={conv.title || 'Untitled'} active={conv.id === activeConversationId} id={`${id}${i}`} deleteId={`${id}delete`}
          onSelect={() => onSelect(conv.id)} onDelete={(e) => onDelete(conv.id, e)} />
        {why && <div className="chat-error" role="alert">{NOT_DELETED[why]}</div>}
        </Fragment>
      ); })}
      {list === 'read' && conversations.length === 0 && (
        <div className="chat-thread-empty">No conversations yet</div>
      )}
      {SHOPIFY_SURFACE && list !== 'failed' && conversations.length > 0 && <div className="chat-thread-empty">{COPY_KEPT}</div>}
    </div>
  );
}
