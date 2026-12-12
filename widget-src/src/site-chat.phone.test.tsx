// @vitest-environment jsdom
/**
 * US-15 AC53: the store-wide chat bubble shows on a phone. The chat's own sheet,
 * `chat-styles.css` (US-15 AC99), shares the widget's chat files, so a phone rule
 * written for the widget's own floating button also lands on every storefront
 * page through `health-site-chat.css`. jsdom ignores media queries, so this test applies
 * the stylesheet's rules itself: every rule that matches the mounted bubble
 * and whose media query holds at the given width decides its `display`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { CHAT_STYLES_TEXT } from './testing/styles-text';

vi.mock('./lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('./components/ChatSection', () => ({ ChatSection: () => null }));

const css = CHAT_STYLES_TEXT;

/** Whether a media query holds on a touch screen `width` px wide (phones are coarse, no hover). */
function mediaHolds(query: string, width: number): boolean {
  const touch = width <= 768;
  return query.split(',').some((part) => part.trim().split(/\s+and\s+/).every((feature) => {
    const f = feature.trim().replace(/^\(|\)$/g, '').trim();
    if (f === 'screen' || f === 'all') return true;
    const [name, value = ''] = f.split(':').map((s) => s.trim());
    if (name === 'max-width') return width <= parseFloat(value);
    if (name === 'min-width') return width >= parseFloat(value);
    if (name === 'hover') return (value === 'none') === touch;
    if (name === 'pointer') return (value === 'coarse') === touch;
    return false; // print, prefers-reduced-motion and the rest: not this screen
  }));
}

/** The bubble's `prop` (default `display`) at `width`: the last matching rule in source order
 *  wins. That is the cascade here because no earlier matching rule is more specific than a later one. */
function displayAt(el: Element, width: number, prop = 'display'): string {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  let display = 'unset';
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        if (mediaHolds(rule.media.mediaText, width)) walk(rule.cssRules);
      } else if (rule instanceof CSSStyleRule) {
        let matches = false;
        try { matches = el.matches(rule.selectorText); } catch { matches = false; }
        const value = rule.style.getPropertyValue(prop);
        if (matches && value) display = value;
      }
    }
  };
  walk((style.sheet as CSSStyleSheet).cssRules);
  style.remove();
  return display;
}

async function mountBubble(): Promise<Element> {
  const root = document.createElement('div');
  root.id = 'health-chat-root';
  root.dataset.fabLabel = 'Need help? Ask here';
  root.style.display = 'none';
  document.body.appendChild(root);
  await act(async () => { await import('./chat-loader'); });
  const fab = document.querySelector('.chat-fab');
  expect(fab).not.toBeNull();
  return fab!;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.resetModules();
});
afterEach(() => { document.body.replaceChildren(); });

describe('US-15 AC53: the store-wide chat bubble shows on a phone', () => {
  it('shows on a 375px phone and at the 767px edge', async () => {
    const fab = await mountBubble();
    expect(displayAt(fab, 375)).toBe('flex');
    expect(displayAt(fab, 767)).toBe('flex');
  });

  it('shows on a tablet and a desktop', async () => {
    const fab = await mountBubble();
    expect(displayAt(fab, 768)).toBe('flex');
    expect(displayAt(fab, 1440)).toBe('flex');
  });

  it('control: on a page with the chatbot embed, a phone still hides the bubble', async () => {
    const embed = document.createElement('div');
    embed.id = 'health-chatbot-embed-root';
    document.body.appendChild(embed);
    const fab = await mountBubble();
    expect(displayAt(fab, 375)).toBe('none');
    expect(displayAt(fab, 1440)).toBe('flex');
  });
});

/** The two themes' phone menus as read live on 2026-12-04 (US-15 AC96). Both keep the drawer in a
 *  `<details id="Details-menu-drawer-container">` that the browser marks `open` while it shows:
 *  Dawn (microvitamin.com) adds `menu-opening`, Horizon (drstanfield.com) adds `menu-open`. */
function addThemeMenu(markup: string): void {
  const header = document.createElement('div');
  header.className = 'section-header';
  header.innerHTML = markup;
  document.body.appendChild(header);
}

describe('US-15 AC96: the chat bubble hides while a theme menu is open', () => {
  it('Dawn (microvitamin.com) open menu: the bubble is not displayed', async () => {
    addThemeMenu('<details id="Details-menu-drawer-container" class="menu-drawer-container menu-opening" open><summary aria-expanded="true">Menu</summary><div id="menu-drawer" class="menu-drawer"></div></details>');
    const fab = await mountBubble();
    expect(displayAt(fab, 390)).toBe('none');
  });

  it('Horizon (drstanfield.com) open menu: the bubble is not displayed', async () => {
    addThemeMenu('<details id="Details-menu-drawer-container" class="menu-drawer-container menu-open" open><summary aria-expanded="true">Menu</summary><div class="menu-drawer"></div></details>');
    const fab = await mountBubble();
    expect(displayAt(fab, 390)).toBe('none');
  });

  it('closed menu: the bubble shows', async () => {
    addThemeMenu('<details id="Details-menu-drawer-container" class="menu-drawer-container"><summary aria-expanded="false">Menu</summary><div class="menu-drawer"></div></details>');
    const fab = await mountBubble();
    expect(displayAt(fab, 390)).toBe('flex');
  });

  it('unknown menu markup, or the Dawn cart drawer open: the bubble shows as before', async () => {
    addThemeMenu('<details id="some-other-menu" open><summary aria-expanded="true">Menu</summary></details><div class="menu-drawer menu-open"></div><cart-drawer class="drawer active"></cart-drawer>');
    const fab = await mountBubble();
    expect(displayAt(fab, 390)).toBe('flex');
  });
});

/** Theme layers measured live on 2026-12-03 (US-15 AC95). The bubble mounts at the end of the
 *  body, after the theme's sections, so at an equal z-index it paints on top. */
const BLOG_SIDEBAR_Z = 999; // drstanfield.com `#sidebar-blog`, sticky, in the root stacking context
const CART_DRAWER_Z = 1000; // microvitamin.com Dawn `.drawer`; also the open chat panel

describe('US-15 AC95: the chat bubble stays above the blog sidebar and below the cart drawer', () => {
  it('sits at or above the sidebar and under the drawer, on a desktop and a phone', async () => {
    const fab = await mountBubble();
    for (const width of [1440, 375]) {
      const z = Number(displayAt(fab, width, 'z-index'));
      expect(z).toBeGreaterThanOrEqual(BLOG_SIDEBAR_Z);
      expect(z).toBeLessThan(CART_DRAWER_Z);
    }
  });
});
