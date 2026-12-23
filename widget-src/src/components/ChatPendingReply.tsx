import { ChatMessageBubble } from './ChatMessageBubble';
import type { ChatPending } from '../lib/chat-api';

export function ChatPendingReply({ isLocalSender, pending: { thinking, text, status, sources } }: { isLocalSender: boolean; pending: ChatPending }) {
  // Other tabs get no streaming deltas.
  if (!isLocalSender) {
    return (
      <div className="chat-message chat-message--assistant">
        <div className="chat-loading"><span className="chat-thinking-dots" /></div>
      </div>
    );
  }
  // Use the server's fixed progress lines so screen readers announce the phase
  // without reading every word of the growing summary.
  const phase = status ? `${status}…` : 'Thinking…';
  const reading = sources.length > 0 && <p className="chat-sources">Reading: {sources.join(' · ')}</p>;
  return (
    <>
      <p className="chat-pending-status" aria-live="polite">{text ? 'Answering…' : phase}</p>
      {thinking || !text ? (
        <div className="chat-message chat-message--assistant">
          <div className="chat-loading chat-thinking-panel">
            <span className="chat-thinking-label">{thinking ? 'Thinking (draft notes, not the answer)' : phase}</span>
            {reading}
            {thinking && <p className="chat-thinking-summary">{thinking}</p>}
          </div>
        </div>
      ) : reading}
      {text && <ChatMessageBubble msg={{ id: 'streaming', role: 'assistant', content: text, createdAt: '' }} />}
    </>
  );
}
