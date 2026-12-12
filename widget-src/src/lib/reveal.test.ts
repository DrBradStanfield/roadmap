// @vitest-environment jsdom
// US-62 AC56: a jump up clears a theme header that hides on the way down and comes back on the way up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { revealAndFocus, scrollToTop } from './reveal';

const rect = (top: number, height: number) => ({ top, bottom: top + height, height } as DOMRect);

/** A Shopify header-group section, sticky unless told, its box at `top` (negative while the theme hides it). */
function themeHeader(top: number, height: number, position = 'sticky') {
  const bar = document.body.appendChild(document.createElement('div'));
  bar.className = 'shopify-section shopify-section-group-header-group section-header';
  bar.style.position = position;
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(rect(top, height));
  // Only a header on screen is hit at the viewport's top.
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => (top + height > 1 ? [bar] : []) });
  return bar;
}

function target(top: number) {
  const el = document.body.appendChild(document.createElement('section'));
  el.scrollIntoView = vi.fn();
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(top, 400));
  return el;
}

afterEach(() => {
  document.body.innerHTML = '';
  delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
  vi.restoreAllMocks();
});

describe('US-62 AC56: a theme header hidden on the way down', () => {
  it('a value page above the screen lands 12px under the 57px header the jump up brings back', () => {
    themeHeader(-57, 57);
    const page = target(-700);
    scrollToTop(page);
    expect(page.style.scrollMarginTop).toBe('69px');
    expect(page.scrollIntoView).toHaveBeenCalledWith({ behavior: 'instant', block: 'start' });
  });

  it('a heading above the screen, revealed and focused, leaves the same room', () => {
    themeHeader(-57, 57);
    const heading = target(-300);
    revealAndFocus(heading, 'start');
    expect(heading.style.scrollMarginTop).toBe('69px');
  });

  it('a jump down keeps the header hidden, so it lands 12px under the top', () => {
    themeHeader(-57, 57);
    const page = target(900);
    scrollToTop(page);
    expect(page.style.scrollMarginTop).toBe('12px');
  });

  it('a sticky header that starts above the screen counts at its full height', () => {
    themeHeader(-1, 60);
    const page = target(-700);
    scrollToTop(page);
    expect(page.style.scrollMarginTop).toBe('72px');
  });

  it('a static header scrolled above the screen stays there on the way up, so it adds nothing', () => {
    themeHeader(-57, 57, 'static');
    const page = target(-700);
    scrollToTop(page);
    expect(page.style.scrollMarginTop).toBe('12px');
  });

  it('a header group of an announcement bar and a header, both hidden: the taller one counts, not the sum', () => {
    const bar = document.body.appendChild(document.createElement('div'));
    bar.className = 'shopify-section shopify-section-group-header-group announcement-bar-section';
    bar.style.position = 'sticky';
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(rect(-93, 36));
    themeHeader(-57, 57);
    const page = target(-700);
    scrollToTop(page);
    expect(page.style.scrollMarginTop).toBe('69px');
  });

  // A jump up can land while the theme slides its header back in: 2px of it on screen.
  it.each([
    ['fully on screen', 0],
    ['sliding into view, 2px on screen', -67],
    ['fully hidden', -69],
  ])('a 69px header %s: the page lands 12px under the whole header', (_state, top) => {
    themeHeader(top, 69);
    const page = target(-700);
    scrollToTop(page);
    expect(page.style.scrollMarginTop).toBe('81px');
  });

  it('no theme header (localhost, Pages): 12px under the top', () => {
    const page = target(-700);
    scrollToTop(page);
    expect(page.style.scrollMarginTop).toBe('12px');
  });
});
