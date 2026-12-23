// Entry chunk for chat-embed.liquid and chatbot-embed.liquid: keep React out so it stays a few KB.
import { HOST_ROOT, claimRoot, resolveFabLabel } from './lib/host-page';
import { liftFab } from './lib/fab-lift';
import { transition, type ChatLoad, type ChatLoadEvent } from './lib/chat-load';
import { importChat, type ChatCode } from './chat-import';

type Chat = ReturnType<ChatCode['siteChat']>;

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
  // Rebind each time the bubble shows to clear the footer and the theme's sticky add-to-cart bar.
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
  let chat: Chat | null = null;
  return {
    fab,
    container,
    show,
    busy: (on: boolean) => (on ? fab.setAttribute('aria-busy', 'true') : fab.removeAttribute('aria-busy')),
    // Open the chat before removing the bubble so focus transfers from the bubble.
    open: (mod: ChatCode) => {
      (chat ??= mod.siteChat(container, show)).open();
      stopLift();
      fab.remove();
    },
    // Mounting the panel moves the footer.
    relift: () => { if (fab.isConnected) bindLift(); },
  };
}

function mount() {
  const panel = claimRoot(HOST_ROOT.chatbotEmbed);
  const bubbleRoot = claimRoot(HOST_ROOT.siteChat);
  // The Health Roadmap tool renders its own bubble.
  const bubble = bubbleRoot && !document.getElementById(HOST_ROOT.tool) ? drawBubble(bubbleRoot) : null;
  if (!panel && !bubble) return;

  let load: ChatLoad<ChatCode, Element | null> = { kind: 'idle' };
  function step(event: ChatLoadEvent<ChatCode, Element | null>) {
    const next = transition(load, event);
    load = next.state;
    bubble?.busy(load.kind === 'loading' && load.want.press !== null);
    for (const effect of next.effects) {
      if (effect.type === 'load') {
        // Only a failed import is a failed load. Keep the loaded code for retries.
        importChat(effect.attempt).then(
          (mod) => step({ type: 'loaded', code: mod, focus: document.activeElement }),
          () => step({ type: 'failed' }),
        );
      } else if (load.kind === 'ready') {
        const mod = load.code;
        try {
          if (effect.type === 'mount-panel' && panel) {
            mod.mountChatbotEmbed(panel);
            bubble?.relift();
          } else if (effect.type === 'open' && bubble) {
            bubble.open(mod);
          } else if (effect.type === 'report') {
            mod.reportLoadRetries(effect.failures, effect.by);
          }
        } catch {
          // Report tags only to Sentry.
          if (effect.type !== 'report') mod.reportStartFailure(effect.type === 'mount-panel' ? 'panel' : 'bubble');
        }
      }
    }
  }

  if (bubble) {
    bubble.fab.addEventListener('click', () => step({ type: 'press', focus: document.activeElement }));
    bubble.fab.addEventListener('keydown', (e) => { if (e.key === 'Escape') step({ type: 'cancel' }); });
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
