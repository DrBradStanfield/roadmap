// Replies can quote cached health data. The server blanks questions, replies and titles after 30 days.
// A scrubbed copy of each health question is kept with no end date.
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ChatSection } from './components/ChatSection';
import { ErrorBoundary } from './components/ErrorBoundary';
import { loadGuestInputs } from './lib/storage';
import { setAssistantName, resolveChatArticle } from './lib/assistant-config';
import { resolveAssistantName, resolveChatSurface, resolveLoggedIn } from './lib/host-page';
import { initSentry } from './lib/sentry';
import './chat-styles.css';

initSentry();

export function siteChat(container: HTMLElement, onClose: () => void): { open: () => void } {
  setAssistantName(resolveAssistantName(container));
  const isLoggedIn = resolveLoggedIn(container);
  const surface = resolveChatSurface(container);
  const articleHandle = resolveChatArticle(location.pathname);
  const host = document.createElement('div');
  container.append(host);
  const root = createRoot(host);
  const close = () => {
    root.render(null);
    onClose();
  };
  return {
    // Draw the chat before the loader takes its bubble away so no frame shows neither.
    open: () => flushSync(() => root.render(
      <ErrorBoundary>
        <ChatSection
          isLoggedIn={isLoggedIn}
          onClose={close}
          guestInputs={loadGuestInputs}
          surface={surface}
          articleHandle={articleHandle}
        />
      </ErrorBoundary>,
    )),
  };
}
