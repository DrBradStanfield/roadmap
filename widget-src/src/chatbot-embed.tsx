/**
 * Embedded chatbot widget, in the chat bundle's lazy chunk (US-15 AC98).
 * A section block (target: "section") anywhere on the storefront.
 * Syncs live with the FAB and inline ChatSection via BroadcastChannel.
 * Like site-chat.tsx, it sends the cached record as context, and the server
 * stores the question, the reply and a title, blanked after 30 days; a
 * scrubbed copy of a health question is kept with no end date (US-15 AC44).
 */
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ChatEmbed } from './components/ChatEmbed';
import { ErrorBoundary } from './components/ErrorBoundary';
import { computeFormStage, type FormStage } from '@roadmap/health-core/mappings';
import { loadFromLocalStorage, loadGuestInputs, MIRROR_CHANGED_EVENT, MIRROR_KEY } from './lib/storage';
import { setAssistantName } from './lib/assistant-config';
import { resolveAssistantName, resolveLoggedIn } from './lib/host-page';
import { initSentry } from './lib/sentry';
import './chat-styles.css';

initSentry();

function readFormStage(): FormStage {
  const cached = loadFromLocalStorage();
  return cached ? computeFormStage(cached.inputs, cached.previousMeasurements) : 1;
}

function ChatEmbedRoot({ isLoggedIn }: { isLoggedIn: boolean }) {
  const [formStage, setFormStage] = useState<FormStage>(() => readFormStage());

  useEffect(() => {
    const recompute = () => {
      const next = readFormStage();
      setFormStage(prev => prev === next ? prev : next);
    };
    // Another tab's write to the mirror; a null key is a clear of all storage.
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key !== MIRROR_KEY) return;
      recompute();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(MIRROR_CHANGED_EVENT, recompute);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(MIRROR_CHANGED_EVENT, recompute);
    };
  }, []);

  // The chat context, read as each message is sent: see useChatState.
  return <ChatEmbed isLoggedIn={isLoggedIn} guestInputs={loadGuestInputs} muted={formStage < 4} />;
}

/** The panel on its root; chat-loader.ts calls it as soon as the page has one (US-15 AC98). */
export function mountChatbotEmbed(container: HTMLElement) {
  setAssistantName(resolveAssistantName(container));

  const isLoggedIn = resolveLoggedIn(container);

  const root = createRoot(container);
  // flushSync: the panel is in the page when this returns, so the bubble's lift measures the page with it.
  flushSync(() => root.render(
    <ErrorBoundary>
      <ChatEmbedRoot isLoggedIn={isLoggedIn} />
    </ErrorBoundary>,
  ));
}
