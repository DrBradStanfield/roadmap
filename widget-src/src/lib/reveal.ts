/**
 * How far the storefront's own sticky or fixed bar (the theme's header) reaches
 * down the viewport, in px; 0 when there is none (localhost, Pages). Read at the
 * moment of a jump: a theme's header can hide or grow as the page scrolls.
 */
export function stickyTop(): number {
  let bottom = 0;
  for (const hit of document.elementsFromPoint?.(window.innerWidth / 2, 1) ?? []) {
    for (let el: Element | null = hit; el && el !== document.body && !el.matches('.health-tool'); el = el.parentElement) {
      const { position } = getComputedStyle(el);
      if (position === 'fixed' || position === 'sticky') { bottom = Math.max(bottom, el.getBoundingClientRect().bottom); break; }
    }
  }
  return Math.max(0, Math.round(bottom));
}

/** A jump up brings back a theme header that hides on the way down (Dawn's "on scroll up", on
 *  microvitamin.com): above the screen at the jump, or still sliding in, so stickyTop reads it short.
 *  Room for all of it, 12px under. */
export function topMargin(el: HTMLElement): string {
  let hidden = 0;
  if (el.getBoundingClientRect().top < 0) {
    for (const header of document.querySelectorAll('.shopify-section-group-header-group')) {
      const { position } = getComputedStyle(header);
      const box = header.getBoundingClientRect();
      if ((position === 'sticky' || position === 'fixed') && box.top < 0) hidden = Math.max(hidden, box.height);
    }
  }
  return `${Math.max(stickyTop(), Math.round(hidden)) + 12}px`;
}

/** Calls `measure` each time the theme's header may reach a different depth: Dawn (microvitamin.com) hides its sticky
 *  header on the way down and brings it back on the way up by a class on its section, then a slide. Watches that class
 *  and the slide's end, never the scroll itself. Returns the stop; nothing to watch on a page with no such header. */
export function onHeaderChange(measure: () => void): () => void {
  const headers = [...document.querySelectorAll('.shopify-section-group-header-group, .section-header')];
  const observer = new MutationObserver(() => measure());
  for (const header of headers) {
    observer.observe(header, { attributes: true, attributeFilter: ['class', 'style'] });
    header.addEventListener('transitionend', measure);
  }
  return () => {
    observer.disconnect();
    for (const header of headers) header.removeEventListener('transitionend', measure);
  };
}

/** Scroll an element to the top of the viewport, clear of the theme's sticky header, 12px below it.
 *  Not smooth means at once: 'auto' would take the theme's `scroll-behavior: smooth`, which on
 *  drstanfield.com slid a value page in from 7000px away for up to a second. */
export function scrollToTop(el: HTMLElement | null | undefined, smooth = false): void {
  if (!el) return;
  el.style.scrollMarginTop = topMargin(el);
  el.scrollIntoView?.({ behavior: smooth ? 'smooth' : 'instant', block: 'start' });
}

/** Scroll an element into view and move the focus to it, without a second jump:
 *  a pill's section, the banner's card, the page's title (US-62 AC17, AC19, AC25),
 *  never under the theme's sticky header. */
export function revealAndFocus(el: HTMLElement | null | undefined, block: ScrollLogicalPosition, smooth = true): void {
  if (el) el.style.scrollMarginTop = topMargin(el);
  el?.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block });
  el?.focus({ preventScroll: true });
}
