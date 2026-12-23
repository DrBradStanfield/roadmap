// This is the app's own store, fixed at boot. Never use it for a request's shop.
import * as Sentry from '@sentry/react-router';

export const BRAND_SHOP_DOMAIN = 'microvitamin.myshopify.com';
export const EDU_SHOP_DOMAIN = 'sz5utw-1r.myshopify.com';

export type StoreKind = 'brand' | 'edu';

export function storeKind(shopDomain: string): StoreKind {
  return shopDomain === EDU_SHOP_DOMAIN ? 'edu' : 'brand';
}

const FLY_APP_STORE: Record<string, StoreKind> = {
  'health-tool-app': 'brand',
  'health-tool-edu': 'edu',
};

const PLAIN_MYSHOPIFY_HOST = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

export type StoreIdentity =
  | { ok: true; kind: StoreKind; shopDomain: string }
  | { ok: false; reason: 'unknown-app'; flyAppName: string }
  | { ok: false; reason: 'malformed-domain' | 'unknown-shop'; flyAppName: string; expected: StoreKind }
  | { ok: false; reason: 'mismatch'; flyAppName: string; expected: StoreKind; named: StoreKind };

export function storeIdentity(env: { flyAppName?: string; shopDomain?: string }): StoreIdentity {
  const shopDomain = env.shopDomain?.trim().toLowerCase() || BRAND_SHOP_DOMAIN;
  const flyAppName = env.flyAppName;
  if (!flyAppName) return { ok: true, kind: storeKind(shopDomain), shopDomain };
  const expected = FLY_APP_STORE[flyAppName];
  if (!expected) return { ok: false, reason: 'unknown-app', flyAppName };
  if (!PLAIN_MYSHOPIFY_HOST.test(shopDomain)) return { ok: false, reason: 'malformed-domain', flyAppName, expected };
  if (shopDomain !== BRAND_SHOP_DOMAIN && shopDomain !== EDU_SHOP_DOMAIN) {
    return { ok: false, reason: 'unknown-shop', flyAppName, expected };
  }
  const named = storeKind(shopDomain);
  if (named !== expected) return { ok: false, reason: 'mismatch', flyAppName, expected, named };
  return { ok: true, kind: named, shopDomain };
}

// Report the app name and store kinds only, never the domain.
function describeFailure(id: Exclude<StoreIdentity, { ok: true }>): string {
  const head = `Store identity check failed on Fly app ${id.flyAppName}`;
  const tail = 'Store-specific crons (trending) are off.';
  switch (id.reason) {
    case 'unknown-app': return `${head}: no known store for this app. ${tail}`;
    case 'malformed-domain': return `${head}: SHOPIFY_SHOP_DOMAIN is not a plain *.myshopify.com host (this app serves the ${id.expected} store). ${tail}`;
    case 'unknown-shop': return `${head}: SHOPIFY_SHOP_DOMAIN is neither known shop (this app serves the ${id.expected} store). ${tail}`;
    case 'mismatch': return `${head}: SHOPIFY_SHOP_DOMAIN names the ${id.named} store, this app serves the ${id.expected} store. ${tail}`;
  }
}

const STORE_IDENTITY = storeIdentity({
  flyAppName: process.env.FLY_APP_NAME,
  shopDomain: process.env.SHOPIFY_SHOP_DOMAIN,
});

let failureReported = false;

// On null, act as no store. Store-specific crons must stay off.
export function ownStore(): { kind: StoreKind; shopDomain: string } | null {
  if (STORE_IDENTITY.ok) return STORE_IDENTITY;
  if (!failureReported) {
    failureReported = true;
    const message = describeFailure(STORE_IDENTITY);
    console.error(message);
    Sentry.captureException(new Error(message), {
      tags: { feature: 'store_identity', fly_app: STORE_IDENTITY.flyAppName, reason: STORE_IDENTITY.reason },
    });
  }
  return null;
}
