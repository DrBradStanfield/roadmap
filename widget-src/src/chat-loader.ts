/**
 * The storefront chat bundle's entry (health-site-chat.js, US-15 AC98): a few KB,
 * no React. Both chat blocks load it as a module (chat-embed.liquid, the store-wide
 * bubble on every page; chatbot-embed.liquid, the embedded panel), so it runs once
 * per page. It draws the bubble at once, with the look, words and lift the chat drew
 * before, and imports the chat's code (chat-bundle.ts, a lazy chunk) on the bubble's
 * intent or press; a page with the panel's root imports it at once. One load state
 * (lib/chat-load.ts) serves both. claimRoot keeps a root from being mounted twice.
 */
import { HOST_ROOT, claimRoot, resolveFabLabel } from './lib/host-page';
import { liftFab } from './lib/fab-lift';
import { transition, type ChatLoad, type ChatLoadEvent } from './lib/chat-load';
import { importChat, type ChatCode } from './chat-import';

type Chat = ReturnType<ChatCode['siteChat']>;
/** What a landed load hands the state: the chunk, and the bubble's chat, made once. */
interface Loaded {
  mod: ChatCode;
  chat: Chat | null;
}

/** The bubble the chat drew before its code loads: the same button the chat's code drew. */
function drawBubble(container: HTMLElement) {
  const fab = document.createElement('button');
  fab.className = 'chat-fab no-print';
  fab.setAttribute('aria-label', 'Open chat');
  const icon = document.createElement('span');
  icon.className = 'chat-fab-icon';
  icon.textContent = '💬';
  const text = document.createElement('span');
  text.className = 'chat-fab-label';
  text.textContent = resolveFabLabel(container);
  fab.append(icon, text);
  container.style.display = '';
  // Lift the bubble clear of the footer and the theme's sticky add-to-cart bar, bound each time it shows.
  let stopLift = () => {};
  const bindLift = () => {
    stopLift();
    stopLift = liftFab(fab);
  };
  const show = () => {
    container.prepend(fab);
    bindLift();
  };
  show();
  return {
    fab,
    container,
    show,
    // A press waiting for the code shows at once: busy, with the chat's own pulse (chat-input.css).
    busy: (on: boolean) => (on ? fab.setAttribute('aria-busy', 'true') : fab.removeAttribute('aria-busy')),
    // The chat is drawn while the bubble is still on the page, so it takes the focus as before (useChatDialog).
    open: (chat: Chat) => {
      chat.open();
      stopLift();
      fab.remove();
    },
    // The panel, drawn later, moves the footer. While the chat is open the bubble is off the page.
    relift: () => { if (fab.isConnected) bindLift(); },
  };
}

function mount() {
  const panel = claimRoot(HOST_ROOT.chatbotEmbed);
  const bubbleRoot = claimRoot(HOST_ROOT.siteChat);
  // The Health Roadmap tool renders its own chat FAB, so suppress the
  // site-wide bubble on any page where the tool is present (prevents a double
  // bubble on the homepage / roadmap page). On stores/pages without the tool,
  // the site chat shows everywhere. Replaces the old per-page liquid rules.
  const bubble = bubbleRoot && !document.getElementById(HOST_ROOT.tool) ? drawBubble(bubbleRoot) : null;
  if (!panel && !bubble) return;

  let load: ChatLoad<Loaded, Element | null> = { kind: 'idle' };
  const landed = (mod: ChatCode) => {
    let chat: Chat | null;
    try {
      chat = bubble ? mod.siteChat(bubble.container, bubble.show) : null;
    } catch {
      step({ type: 'failed' }); // the chat could not be made: busy clears, the bubble stays usable
      return;
    }
    step({ type: 'loaded', code: { mod, chat }, focus: document.activeElement });
  };
  function step(event: ChatLoadEvent<Loaded, Element | null>) {
    const next = transition(load, event);
    load = next.state;
    bubble?.busy(load.kind === 'loading' && load.want.press !== null);
    for (const effect of next.effects) {
      if (effect.type === 'load') {
        importChat(effect.attempt).then(landed, () => step({ type: 'failed' }));
      } else if (load.kind === 'ready') { // every other effect comes with the step into ready
        const { mod, chat } = load.code;
        // A throw here leaves the state ready, not busy, the bubble on the page (it goes only after
        // the chat opened): the next press tries again without loading the code twice.
        try {
          if (effect.type === 'mount-panel' && panel) {
            mod.mountChatbotEmbed(panel);
            bubble?.relift();
          } else if (effect.type === 'open' && bubble && chat) {
            bubble.open(chat);
          } else if (effect.type === 'report') {
            mod.reportLoadRetries(effect.failures, effect.by);
          }
        } catch { /* nothing more to do: the page keeps a usable bubble */ }
      }
    }
  }

  if (bubble) {
    bubble.fab.addEventListener('click', () => step({ type: 'press', focus: document.activeElement }));
    bubble.fab.addEventListener('keydown', (e) => { if (e.key === 'Escape') step({ type: 'cancel' }); });
    // A pointer or focus coming to the bubble starts the load, so a press waits less (one load either way).
    for (const type of ['pointerenter', 'focusin', 'touchstart'] as const) {
      bubble.fab.addEventListener(type, () => step({ type: 'intent' }), { passive: true });
    }
  }
  if (panel) step({ type: 'panel' });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount);
} else {
  mount();
}
