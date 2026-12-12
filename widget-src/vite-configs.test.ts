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
import { resolve } from 'node:path';
import { resolveConfig } from 'vite';
import vitest from '../vitest.config';
import { describe, expect, it } from 'vitest';
import shopifyProd from './vite.config.shopify-prod';
import siteChat from './vite.config.site-chat';
import shopifyDev from './vite.config.shopify-dev';
import standaloneFactory from './vite.config.standalone';
import widgets from './vite.config.widgets';

const SURFACE_KEY = 'import.meta.env.VITE_SHOPIFY_SURFACE';

const SHOPIFY_SURFACE_BUNDLES = {
  'vite.config.shopify-prod.ts': shopifyProd,
  // Also the embedded chatbot (US-15 AC2a, AC97): one chat bundle for both chat blocks.
  'vite.config.site-chat.ts': siteChat,
  // The Shopify-like localhost: the storefront widget against a stubbed proxy.
  'vite.config.shopify-dev.ts': shopifyDev,
  // US-74 AC5/AC8: the single-topic widgets, whose usage events need the flag.
  'vite.config.widgets.ts': widgets,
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
  it('checks the four built configs', () => expect(ALL).toHaveLength(4));
  for (const [name, config] of ALL) {
    it(`${name} sets the release health-tool-widget@<git hash>`, () => {
      expect(config.define?.__SENTRY_RELEASE__).toBe(JSON.stringify(`health-tool-widget@${gitHash}`));
    });
  }
});

describe('US-64 AC24: Vite and Vitest follow the health-core package exports', () => {
  for (const [name, config] of Object.entries({ ...SHOPIFY_SURFACE_BUNDLES, ...NON_SURFACE_BUNDLES, vitest })) {
    it(name, async () => {
      const resolved = await resolveConfig({ configFile: false, resolve: config.resolve }, 'build');
      const lookup = resolved.createResolver();
      const from = resolve(__dirname, 'src/site-chat.tsx');
      expect(await lookup('@roadmap/health-core/units', from)).toBe(resolve(__dirname, '../packages/health-core/src/units.ts'));
      expect(await lookup('@roadmap/health-core/units.ts', from)).toBeUndefined();
    });
  }
});
