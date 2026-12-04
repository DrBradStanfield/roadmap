/**
 * US-15 AC2 — chat_opened must actually emit on every Shopify chat surface.
 * Regression story: see the VITE_SHOPIFY_SURFACE comment in
 * vite.config.site-chat.ts (2026-W33 product-health report). Surface flags
 * are per-bundle `define`s, so a bundle that mounts an emitting shared
 * component MUST declare its surface here or the events silently vanish —
 * the triage test below forces every config file (current and future)
 * through that decision explicitly, in BOTH directions: Shopify-surface
 * bundles must define the flag, and non-surface bundles (above all the
 * GitHub Pages build, marketed as "no Brad server") must never gain it.
 */
import { execSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import shopifyProd from './vite.config.shopify-prod';
import siteChat from './vite.config.site-chat';
import shopifyDev from './vite.config.shopify-dev';
import chatbot from './vite.config.chatbot';
import upload from './vite.config.upload';
import standaloneFactory from './vite.config.standalone';
import widgets from './vite.config.widgets';

const SURFACE_KEY = 'import.meta.env.VITE_SHOPIFY_SURFACE';

const SHOPIFY_SURFACE_BUNDLES = {
  'vite.config.shopify-prod.ts': shopifyProd,
  'vite.config.site-chat.ts': siteChat,
  // The Shopify-like localhost: the storefront widget against a stubbed proxy.
  'vite.config.shopify-dev.ts': shopifyDev,
  // US-74 AC5/AC8: the single-topic widgets, whose usage events need the flag.
  'vite.config.widgets.ts': widgets,
  // US-15 AC2a (leads B-3, W2-1): the embedded chatbot, a theme-extension block on
  // both storefronts, so its one event (chat_thinking_opened) needs the flag.
  'vite.config.chatbot.ts': chatbot,
};

// Bundles that must NEVER declare the flag. Every vite.config.*.ts must
// appear in exactly one of the two lists, so a new bundle cannot skip triage.
const NON_SURFACE_BUNDLES = {
  // GitHub Pages self-host build — "no Brad server": must never be a
  // Shopify surface, or events would post the user's traffic to the one
  // backend that build promises to avoid.
  'vite.config.standalone.ts': standaloneFactory({
    command: 'build',
    mode: 'production',
  }),
  // Extraction worker bundle — no React, no event emit sites.
  'vite.config.upload.ts': upload,
};

describe('vite bundle surface-flag triage (US-15 AC2)', () => {
  it('every vite config is classified Shopify-surface or not', () => {
    const configs = readdirSync(new URL('.', import.meta.url))
      .filter((f) => /^vite\.config\..+\.ts$/.test(f))
      .sort();
    const classified = [
      ...Object.keys(SHOPIFY_SURFACE_BUNDLES),
      ...Object.keys(NON_SURFACE_BUNDLES),
    ].sort();
    expect(configs).toEqual(classified);
  });

  for (const [name, config] of Object.entries(SHOPIFY_SURFACE_BUNDLES)) {
    it(`${name} defines ${SURFACE_KEY} = "true"`, () => {
      expect(config.define?.[SURFACE_KEY]).toBe(JSON.stringify('true'));
    });
  }

  for (const [name, config] of Object.entries(NON_SURFACE_BUNDLES)) {
    it(`${name} does NOT define ${SURFACE_KEY}`, () => {
      expect(config.define?.[SURFACE_KEY]).toBeUndefined();
    });
  }
});

// US-49 AC4: every widget bundle tags its errors with the release name the
// deploy uploads the storefront source maps under (`sentry:sourcemaps` in
// widget-src/package.json), so an error can be tied to the deploy that shipped it.
describe('every vite bundle defines __SENTRY_RELEASE__ (US-49 AC4)', () => {
  let gitHash = 'dev';
  try {
    gitHash = execSync('git rev-parse --short HEAD').toString().trim();
  } catch {
    /* not a git checkout */
  }
  // The dev:shopify server (vite.config.shopify-dev.ts) ships no bundle and
  // runs only on localhost, where Sentry is off (US-20 AC5,
  // src/lib/sentry-enabled.test.ts), so there is no deploy to tag.
  const DEV_ONLY = new Set(['vite.config.shopify-dev.ts']);
  const ALL = Object.entries({ ...SHOPIFY_SURFACE_BUNDLES, ...NON_SURFACE_BUNDLES })
    .filter(([name]) => !DEV_ONLY.has(name));
  it('checks the six built configs', () => expect(ALL).toHaveLength(6));
  for (const [name, config] of ALL) {
    it(`${name} sets the release health-tool-widget@<git hash>`, () => {
      expect(config.define?.__SENTRY_RELEASE__).toBe(JSON.stringify(`health-tool-widget@${gitHash}`));
    });
  }
});

// US-12 AC33: the upload bundle is an ES module whose chunks sit beside it on the theme extension's CDN.
// Vite's preload helper resolves a chunk's deps by `base`: "/" would ask the store's root for them.
describe('the upload bundle resolves its chunks beside itself (US-12 AC33)', () => {
  it('vite.config.upload.ts builds with a relative base', () => expect(upload.base).toBe('./'));
});
