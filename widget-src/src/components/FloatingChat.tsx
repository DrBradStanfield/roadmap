import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { CHAT_BUBBLES } from './icons';
import { LazyChatSection } from './lazy-parts';
import type { useChatSectionProps } from '../hooks/usePageChat';

// HealthTool's floating chat on a mid-width desktop: the button, then the panel it opens.
export function FloatingChat({ floatingChat, floatingChatOpen, setFloatingChatOpen, formStage, chatSectionProps }: {
  floatingChat: boolean;
  floatingChatOpen: boolean;
  setFloatingChatOpen: Dispatch<SetStateAction<boolean>>;
  formStage: number;
  chatSectionProps: ReturnType<typeof useChatSectionProps>;
}) {
  // The button stays while the panel's code loads on the first press (lazy-parts.tsx).
  const button = (
    <button
      className="chat-fab no-print"
      onClick={() => setFloatingChatOpen(true)}
      aria-label="Open chat"
    >
      <svg className="chat-fab-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{CHAT_BUBBLES}</svg>
      <span className="chat-fab-label">Ask about your health</span>
    </button>
  );
  return (
    <>
      {/* Floating chat FAB + expanded panel — portaled to body so their
          position: fixed doesn't resolve against the transform'd .health-tool. */}
      {/* The chat waits for the onboarding's four answers (US-62 AC13); an
          open panel stays through an answer retyped, its wording muted. Only
          where no chat is on screen already: the phone has its Chat tab, and
          from 1200px the chat column shows (US-62 AC14). */}
      {floatingChat && !floatingChatOpen && createPortal(button, document.body)}
      {floatingChat && floatingChatOpen && createPortal(
        <LazyChatSection
          loading={button}
          startExpanded
          muted={formStage < 4}
          onClose={() => setFloatingChatOpen(false)}
          {...chatSectionProps}
        />,
        document.body,
      )}
    </>
  );
}
