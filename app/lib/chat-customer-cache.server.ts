import type { AdminApiContext } from '../shopify.server';
import { getCustomerOrders } from './route-helpers.server';
import { boundedMap, isLive, sweepExpired } from './rate-limiter';

const ORDER_CACHE_TTL = 10 * 60_000; // 10 minutes
const ORDER_CACHE_MAX_KEYS = 10_000;
const orderCache = new Map<string, { summary: string; expiresAt: number }>();
const expiresAtOf = (entry: { expiresAt: number }) => entry.expiresAt;
sweepExpired(orderCache, expiresAtOf, 5 * 60_000);
const orderRoom = boundedMap(orderCache, expiresAtOf, { name: 'order summaries', maxKeys: ORDER_CACHE_MAX_KEYS });

export async function getCachedOrders(admin: AdminApiContext, customerId: string): Promise<string> {
  const cached = orderCache.get(customerId);
  if (cached && isLive(cached.expiresAt, Date.now())) return cached.summary;

  const summary = await getCustomerOrders(admin, customerId);
  const ttl = summary ? ORDER_CACHE_TTL : 2 * 60_000;
  orderRoom(customerId, Date.now());
  orderCache.set(customerId, { summary, expiresAt: Date.now() + ttl });
  return summary;
}
