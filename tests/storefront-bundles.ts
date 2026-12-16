import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const assetsDir = fileURLToPath(new URL('../extensions/health-tool-widget/assets/', import.meta.url));
export const storefrontJs = existsSync(assetsDir) ? readdirSync(assetsDir).filter(f => f.endsWith('.js')) : [];

// Only the CI step that builds both groups requires the output. Unit shards start without it.
export function missingBundles(group: 'main' | 'all'): boolean {
  const entries = ['health-plan-v2.js'];
  if (group === 'all') entries.push('health-site-chat.js', 'health-widgets.js');
  const missing = entries.filter(name => !storefrontJs.includes(name));
  if (!missing.length) return false;
  const message = `Missing ${missing.join(', ')}. Run npm run build:shopify-prod && npm run build:widget`;
  if (process.env.REQUIRE_STOREFRONT === 'true') throw new Error(message);
  console.warn(`Skipping storefront bundle checks. ${message}`);
  return true;
}
