import { observeVisibility } from './observe-visibility';

// Gap (px) above the footer.
const FAB_FOOTER_GAP = 16;
// Gap (px) above the theme's sticky add-to-cart bar.
const FAB_STICKY_ATC_GAP = 12;
// Resting offset (px) from the viewport bottom. Matches the CSS default.
const FAB_BASE_BOTTOM = 24;

// Keep transform free for the FAB's hover scale and entrance animation.
// Plain DOM only: the chat loader runs this before React loads.
export function liftFab(fab: HTMLElement): () => void {
  const footer =
    document.querySelector<HTMLElement>('footer') ||
    document.querySelector<HTMLElement>('.shopify-section-group-footer-group');
  const stickyAtc = document.getElementById('md-sticky-atc');
  if (!footer && !stickyAtc) return () => {};

  let frame = 0;
  const reposition = () => {
    frame = 0;
    let bottom = FAB_BASE_BOTTOM;
    if (footer) {
      const overlap = window.innerHeight - footer.getBoundingClientRect().top;
      if (overlap > FAB_BASE_BOTTOM) {
        bottom = Math.max(bottom, overlap + FAB_FOOTER_GAP);
      }
    }
    if (stickyAtc && stickyAtc.classList.contains('show')) {
      // offsetHeight is unaffected by the bar's slide-in transform.
      bottom = Math.max(bottom, stickyAtc.offsetHeight + FAB_STICKY_ATC_GAP);
    }
    if (bottom > FAB_BASE_BOTTOM) {
      fab.style.setProperty('--chat-fab-bottom', `${Math.round(bottom)}px`);
      fab.classList.add('chat-fab-docked');
    } else {
      fab.style.removeProperty('--chat-fab-bottom');
      fab.classList.remove('chat-fab-docked');
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(reposition);
  };

  // Shopify Horizon can scroll an inner wrapper. Scroll events don't bubble,
  // so listen on the document during capture.
  let listening = false;
  const startListening = () => {
    if (listening) return;
    listening = true;
    document.addEventListener('scroll', schedule, { passive: true, capture: true });
    window.addEventListener('resize', schedule, { passive: true });
  };
  const stopListening = () => {
    if (!listening) return;
    listening = false;
    document.removeEventListener('scroll', schedule, { capture: true } as EventListenerOptions);
    window.removeEventListener('resize', schedule);
  };

  // Without IntersectionObserver in Lockdown Mode, keep listening.
  let stopObserving = () => {};
  if (footer) {
    stopObserving = observeVisibility(footer, (visible) => {
      if (visible) startListening();
      else stopListening();
      schedule();
    }, { threshold: 0 });
  }

  // The bar toggles its own show class. Keep its resize handler distinct
  // or stopListening() will silently detach it too.
  let barObserver: MutationObserver | null = null;
  const onWindowResize = () => schedule();
  if (stickyAtc) {
    barObserver = new MutationObserver(schedule);
    barObserver.observe(stickyAtc, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', onWindowResize, { passive: true });
  }

  // On remount the obstacles may already be on screen with no callback coming.
  schedule();

  return () => {
    stopObserving();
    stopListening();
    if (barObserver) barObserver.disconnect();
    if (stickyAtc) window.removeEventListener('resize', onWindowResize);
    if (frame) cancelAnimationFrame(frame);
    fab.style.removeProperty('--chat-fab-bottom');
    fab.classList.remove('chat-fab-docked');
  };
}
