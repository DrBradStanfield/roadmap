// Depth of the theme's header in px, or 0 if absent. It can hide or grow as the page scrolls.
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

// A jump up brings back Dawn's hidden header. While it slides in, stickyTop reads it short.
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

// Dawn hides and shows its sticky header by a class on its section, then a slide.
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

// 'auto' would take the theme's `scroll-behavior: smooth`.
export function scrollToTop(el: HTMLElement | null | undefined, smooth = false): void {
  if (!el) return;
  el.style.scrollMarginTop = topMargin(el);
  el.scrollIntoView?.({ behavior: smooth ? 'smooth' : 'instant', block: 'start' });
}

export function revealAndFocus(el: HTMLElement | null | undefined, block: ScrollLogicalPosition, smooth = true): void {
  if (el) el.style.scrollMarginTop = topMargin(el);
  el?.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block });
  el?.focus({ preventScroll: true });
}
