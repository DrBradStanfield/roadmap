/**
 * The store-wide chat bubble's chat (US-15 AC98). chat-loader.ts draws the
 * bubble on every storefront page except the roadmap page (where HealthTool
 * handles its own chat) and loads this, in the chat bundle's lazy chunk, on
 * the bubble's first press. Reads cached health data from localStorage
 * (entered on roadmap page) and sends it as chat context. Not a local-first surface: the server stores the
 * question, the reply (which can quote that context) and a title, blanked
 * after 30 days (US-15 AC7/AC8, app/lib/chat-purge-cron.server.ts). Just
 * before a health question is blanked, a scrubbed copy is kept with no end
 * date (US-15 AC44).
 */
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

/** The bubble's chat on `container`, the bubble's root. `open` draws the chat
 *  at once; its close unmounts it and calls `onClose`, so the loader shows its
 *  bubble again in the same task, as the bubble came back before. */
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
    // flushSync: the chat is drawn before the loader takes its bubble away, so no frame shows neither.
    open: () => flushSync(() => root.render(
      <ErrorBoundary>
        {/* The chat context, read as each message is sent: see useChatState. */}
        <ChatSection
          isLoggedIn={isLoggedIn}
          startExpanded
          onClose={close}
          guestInputs={loadGuestInputs}
          surface={surface}
          articleHandle={articleHandle}
        />
      </ErrorBoundary>,
    )),
  };
}
