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
    // A null key means all storage was cleared.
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

  return <ChatEmbed isLoggedIn={isLoggedIn} guestInputs={loadGuestInputs} muted={formStage < 4} />;
}

export function mountChatbotEmbed(container: HTMLElement) {
  setAssistantName(resolveAssistantName(container));

  const isLoggedIn = resolveLoggedIn(container);

  const root = createRoot(container);
  // The panel must be in the page when this returns so the bubble's lift measures it.
  flushSync(() => root.render(
    <ErrorBoundary>
      <ChatEmbedRoot isLoggedIn={isLoggedIn} />
    </ErrorBoundary>,
  ));
}
