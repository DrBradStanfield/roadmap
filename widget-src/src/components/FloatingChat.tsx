import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { CHAT_BUBBLES } from './icons';
import { ChatSection } from './ChatSection';
import type { useChatSectionProps } from '../hooks/usePageChat';

export function FloatingChat({ floatingChat, floatingChatOpen, setFloatingChatOpen, formStage, chatSectionProps }: {
  floatingChat: boolean;
  floatingChatOpen: boolean;
  setFloatingChatOpen: Dispatch<SetStateAction<boolean>>;
  formStage: number;
  chatSectionProps: ReturnType<typeof useChatSectionProps>;
}) {
  return (
    <>
      {/* Portal to body so position: fixed doesn't resolve against the transformed .health-tool. */}
      {/* Only show floating chat where no other chat is on screen.
          Wait for four answers, but keep an open panel muted while an answer is retyped. */}
      {floatingChat && !floatingChatOpen && createPortal(
        <button
          className="chat-fab no-print"
          onClick={() => setFloatingChatOpen(true)}
          aria-label="Open chat"
        >
          <svg className="chat-fab-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"
               strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{CHAT_BUBBLES}</svg>
          <span className="chat-fab-label">Ask about your health</span>
        </button>,
        document.body,
      )}
      {floatingChat && floatingChatOpen && createPortal(
        <ChatSection
          muted={formStage < 4}
          onClose={() => setFloatingChatOpen(false)}
          {...chatSectionProps}
        />,
        document.body,
      )}
    </>
  );
}
