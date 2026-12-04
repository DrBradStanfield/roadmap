/**
 * The storefront chat bundle's entry (health-site-chat.js, US-15 AC98): a few KB,
 * no React. Both chat blocks load it as a module (chat-embed.liquid, the store-wide
 * bubble on every page; chatbot-embed.liquid, the embedded panel), so it runs once
 * per page. It draws the bubble at once, with the look, words and lift the chat drew
 * before, and imports the chat's code (chat-bundle.ts, a lazy chunk) on the bubble's
 * first press; a page with the panel's root imports it at once. claimRoot keeps a
 * root from being mounted twice.
 */
import { HOST_ROOT, claimRoot, resolveFabLabel } from './lib/host-page';
import { liftFab } from './lib/fab-lift';
import { retryUrl, transition, type ChatLoad, type ChatLoadEvent } from './lib/chat-load';

/** The built chunk's file, beside this entry (chunkFileNames in vite.config.site-chat.ts). */
const CHAT_CHUNK = 'health-site-chat-chat-bundle.js';
type ChatCode = typeof import('./chat-bundle');
let chunk: Promise<ChatCode> | null = null;
let failures = 0;
/** The chat's chunk, loaded once for the panel and the bubble alike. Browsers keep a failed module
 *  load failed for that URL, so after a failure a build asks for the same file, beside this entry,
 *  under a new query (`retryUrl`); the dev server and tests import it again. The chunk imports this entry by its own URL, so a retried
 *  chunk shares this one instance. */
const loadChat = (): Promise<ChatCode> => (chunk ??= (failures === 0 || import.meta.env.DEV
  ? import('./chat-bundle')
  : import(/* @vite-ignore */ retryUrl(import.meta.url, CHAT_CHUNK, failures))
).catch((error: unknown) => {
  chunk = null;
  failures++;
  throw error;
}));

type Chat = { open: () => void };

/** The bubble the chat drew before its code loads: the same button the chat's code drew. */
function drawBubble(label: string): HTMLButtonElement {
  const fab = document.createElement('button');
  fab.className = 'chat-fab no-print';
  fab.setAttribute('aria-label', 'Open chat');
  const icon = document.createElement('span');
  icon.className = 'chat-fab-icon';
  icon.textContent = '💬';
  const text = document.createElement('span');
  text.className = 'chat-fab-label';
  text.textContent = label;
  fab.append(icon, text);
  return fab;
}

/** Draws the bubble; returns what measures its lift again (the panel, drawn later, moves the footer). */
function mountBubble(container: HTMLElement): (() => void) | undefined {
  // The Health Roadmap tool renders its own chat FAB, so suppress the
  // site-wide bubble on any page where the tool is present (prevents a double
  // bubble on the homepage / roadmap page). On stores/pages without the tool,
  // the site chat shows everywhere. Replaces the old per-page liquid rules.
  if (document.getElementById(HOST_ROOT.tool)) return;

  container.style.display = '';
  const fab = drawBubble(resolveFabLabel(container));
  // Lift the bubble clear of the footer and the theme's sticky add-to-cart bar, bound each time it shows.
  let stopLift = () => {};
  const bindLift = () => {
    stopLift();
    stopLift = liftFab(fab);
  };
  const showBubble = () => {
    container.prepend(fab);
    bindLift();
  };
  showBubble();

  let load: ChatLoad<Chat> = { kind: 'idle' };
  const step = (event: ChatLoadEvent<Chat>) => {
    const next = transition(load, event);
    load = next.state;
    if (next.effect === 'load') {
      loadChat().then(
        (code) => step({ type: 'loaded', chat: code.siteChat(container, showBubble) }),
        () => step({ type: 'failed' }),
      );
    } else if (next.effect === 'open' && load.kind === 'ready') {
      load.chat.open(); // drawn while the bubble is still on the page, as before
      stopLift();
      fab.remove();
    }
  };
  fab.addEventListener('click', () => step({ type: 'press' }));
  // While the chat is open the bubble is off the page; it binds again when it comes back.
  return () => { if (fab.isConnected) bindLift(); };
}

function mount() {
  const panel = claimRoot(HOST_ROOT.chatbotEmbed);
  const bubble = claimRoot(HOST_ROOT.siteChat);
  const relift = bubble ? mountBubble(bubble) : undefined;
  if (panel) {
    void loadChat().then((code) => {
      code.mountChatbotEmbed(panel);
      relift?.();
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount);
} else {
  mount();
}
