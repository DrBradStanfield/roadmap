import { unauthenticated, type AdminApiContext } from '../shopify.server';
import type { CronLockName } from './supabase-cron-lock.server';
import { loadBlogIndex, type BlogIndexEntry } from './blog-index.server';
import { withTimeout, nzNowParts } from './cron-helpers.server';
import { dailyCron, MACHINE_LABEL } from './daily-cron.server';
import { ownStore, storeKind } from './store.server';

// The lock date follows NZ midnight.
const TARGET_HOUR_NZ = 3;

// Both stores share Supabase. Each needs its own lock or only one metafield gets written.
const STORE = ownStore();
// An unknown store must never claim either lock.
export const TRENDING_LOCK_NAME: CronLockName | null =
  STORE && (STORE.kind === 'edu' ? 'trending_cron_edu' : 'trending_cron');

// Must cover the entire baseline window. Days before publication inflate the ratio.
const MIN_ARTICLE_AGE_DAYS = 45;
const MIN_CURRENT_7D_VIEWS = 50;
// A denominator floor must never exclude an article.
const MIN_BASELINE_WEEKLY_VIEWS = 12;
const TOP_N = 5;
// Must match QUERY_PRIOR_BASELINE or the weekly rate drifts.
const BASELINE_WINDOW_DAYS = 37;

const ARTICLE_URL_RE = /^\/(?:[a-z-]+\/)?blogs\/articles\/([\w-]+)\/?$/;

// Allow a day for Shopify analytics lag. ShopifyQL uses pre-aggregated metric names.
// Landing-page sessions count visits that entered at each URL.
const QUERY_LAST_7D =
  'FROM sessions SHOW sessions GROUP BY landing_page_path SINCE -8d UNTIL -1d ORDER BY sessions DESC LIMIT 500';
const QUERY_PRIOR_BASELINE =
  'FROM sessions SHOW sessions GROUP BY landing_page_path SINCE -45d UNTIL -9d ORDER BY sessions DESC LIMIT 500';

const METAFIELD_NAMESPACE = 'health_roadmap';
const METAFIELD_KEY = 'trending_articles';

const cron = STORE && TRENDING_LOCK_NAME && dailyCron({
  label: 'Trending cron',
  feature: 'trending_cron',
  lockName: TRENDING_LOCK_NAME,
  targetHour: TARGET_HOUR_NZ,
  clock: nzNowParts,
  startLog: `Trending cron started (will run on first tick ≥ ${TARGET_HOUR_NZ}:00 NZ daily, machine: ${MACHINE_LABEL}, shop: ${STORE.shopDomain}, lock: ${TRENDING_LOCK_NAME})`,
  run: async () => {
    console.log(`Trending cron: starting daily processing (machine: ${MACHINE_LABEL})`);
    const ranked = await computeAndWriteTrending();
    return `Trending cron: completed, wrote ${ranked.length} entries`;
  },
});
export const startTrendingCron = (): void => cron?.start();
export const stopTrendingCron = (): void => cron?.stop();

interface UrlViewRow {
  url: string;
  views: number;
}

// Shopify can return top-level errors with null data, bypassing userErrors checks.
function assertNoTopLevelErrors(body: { data?: unknown; errors?: unknown }, context: string): void {
  if (Array.isArray(body?.errors) && body.errors.length > 0) {
    throw new Error(`${context}: top-level GraphQL errors: ${JSON.stringify(body.errors)}`);
  }
}

async function runShopifyQL(admin: AdminApiContext, query: string): Promise<UrlViewRow[]> {
  const result = await admin.graphql(
    `query RunShopifyQL($query: String!) {
      shopifyqlQuery(query: $query) {
        parseErrors
        tableData {
          columns { name dataType }
          rows
        }
      }
    }`,
    { variables: { query } },
  );

  const body = await result.json();
  assertNoTopLevelErrors(body, 'runShopifyQL');
  const node = body.data?.shopifyqlQuery;

  if (!node) {
    throw new Error(`ShopifyQL returned no data: ${JSON.stringify(body)}`);
  }
  if (Array.isArray(node.parseErrors) && node.parseErrors.length > 0) {
    throw new Error(`ShopifyQL parse error: ${JSON.stringify(node.parseErrors)}`);
  }
  if (!node.tableData) {
    throw new Error(`ShopifyQL returned no tableData: ${JSON.stringify(node)}`);
  }

  const columns: { name: string }[] = node.tableData.columns ?? [];
  if (!columns.some(c => c.name === 'landing_page_path') ||
      !columns.some(c => c.name === 'sessions')) {
    throw new Error(`ShopifyQL columns missing landing_page_path/sessions: ${JSON.stringify(columns)}`);
  }

  // Shopify returns `sessions` as a string even though its column type is INTEGER.
  const rawRows = node.tableData.rows;
  const rows: UrlViewRow[] = [];
  if (Array.isArray(rawRows)) {
    for (const row of rawRows) {
      if (!row || typeof row !== 'object') continue;
      const url = String((row as Record<string, unknown>).landing_page_path ?? '');
      const views = Number((row as Record<string, unknown>).sessions ?? 0);
      if (url && Number.isFinite(views)) rows.push({ url, views });
    }
  }
  return rows;
}

async function getShopId(admin: AdminApiContext): Promise<string> {
  const result = await admin.graphql(`query { shop { id } }`);
  const body = await result.json();
  assertNoTopLevelErrors(body, 'getShopId');
  const id = body.data?.shop?.id;
  if (!id) throw new Error(`getShopId: missing shop.id in response: ${JSON.stringify(body)}`);
  return id;
}

export async function writeTrendingMetafield(
  admin: AdminApiContext,
  shopId: string,
  entries: { handle: string; score: number }[],
): Promise<void> {
  const value = JSON.stringify(entries);
  const result = await admin.graphql(
    `mutation MetafieldsSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id key namespace value updatedAt }
        userErrors { field message code }
      }
    }`,
    {
      variables: {
        metafields: [{
          namespace: METAFIELD_NAMESPACE,
          key: METAFIELD_KEY,
          ownerId: shopId,
          type: 'json',
          value,
        }],
      },
    },
  );
  const body = await result.json();
  assertNoTopLevelErrors(body, 'writeTrendingMetafield');

  const node = body.data?.metafieldsSet;
  if (!node) {
    throw new Error(`Metafield write returned no data node: ${JSON.stringify(body)}`);
  }

  const userErrors = node.userErrors ?? [];
  if (userErrors.length) {
    throw new Error(`Metafield write userErrors: ${JSON.stringify(userErrors)}`);
  }

  const written = node.metafields ?? [];
  if (written.length === 0) {
    throw new Error(`Metafield write returned empty metafields array (no row written): ${JSON.stringify(body)}`);
  }

  // Check the echoed value. Shopify can echo an old record, and an idempotent write
  // legitimately returns the old updatedAt.
  const echoed = String(written[0].value ?? '');
  // Shopify may normalize JSON whitespace.
  let normalizedEcho: string;
  try { normalizedEcho = JSON.stringify(JSON.parse(echoed)); } catch { normalizedEcho = echoed; }
  if (normalizedEcho !== value) {
    throw new Error(
      `Metafield write echoed a different value than submitted — nothing committed. ` +
      `Submitted: ${value} Echoed: ${echoed.slice(0, 500)}`,
    );
  }
  console.log(`Trending: metafield written (id=${written[0].id}, updatedAt=${written[0].updatedAt})`);
}

interface TrendingEntry {
  handle: string;
  score: number;
  current7d: number;
  baselineWeekly: number;
}

// Use the store's own handle in the metafield so Liquid can resolve the article.
export interface StoreHandle {
  storeHandle: string;
  entry: BlogIndexEntry;
}

function handleFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const match = new URL(url).pathname.match(ARTICLE_URL_RE);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

// Commerce traffic can appear under either handle. The index handle is the education
// handle and the commerce handle comes from `commerceUrl`.
export function buildStoreHandleMap(
  entries: BlogIndexEntry[],
  shopDomain: string,
): Map<string, StoreHandle> {
  const map = new Map<string, StoreHandle>();
  for (const entry of entries) {
    if (storeKind(shopDomain) === 'edu') {
      map.set(entry.handle, { storeHandle: entry.handle, entry });
      continue;
    }
    const commerceHandle = handleFromUrl(entry.commerceUrl);
    if (!commerceHandle) continue;
    map.set(commerceHandle, { storeHandle: commerceHandle, entry });
    // Another entry's own handle wins over this alias.
    if (!map.has(entry.handle)) {
      map.set(entry.handle, { storeHandle: commerceHandle, entry });
    }
  }
  return map;
}

function aggregateByStoreHandle(
  rows: UrlViewRow[],
  handleMap: Map<string, StoreHandle>,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const { url, views } of rows) {
    let pathname: string;
    try {
      pathname = url.startsWith('http') ? new URL(url).pathname : url;
    } catch {
      continue;
    }
    const match = pathname.match(ARTICLE_URL_RE);
    if (!match) continue;
    const resolved = handleMap.get(match[1]);
    if (!resolved) continue;
    totals.set(resolved.storeHandle, (totals.get(resolved.storeHandle) ?? 0) + views);
  }
  return totals;
}

export function computeTrending(
  current7dRows: UrlViewRow[],
  priorBaselineRows: UrlViewRow[],
  handleMap: Map<string, StoreHandle>,
  now: Date = new Date(),
): TrendingEntry[] {
  const current7dByHandle = aggregateByStoreHandle(current7dRows, handleMap);
  const priorBaselineByHandle = aggregateByStoreHandle(priorBaselineRows, handleMap);

  const minPublishedAt = new Date(now.getTime() - MIN_ARTICLE_AGE_DAYS * 86400 * 1000);

  const qualifiers: TrendingEntry[] = [];
  const fillPool: TrendingEntry[] = [];

  for (const [handle, current7d] of current7dByHandle) {
    if (current7d <= 0) continue;

    const meta = handleMap.get(handle)?.entry;
    if (!meta) continue;

    const publishedAt = new Date(meta.publishedAt);
    if (Number.isNaN(publishedAt.getTime())) continue;
    if (publishedAt > minPublishedAt) continue;

    const baselineSessions = priorBaselineByHandle.get(handle) ?? 0;
    const baselineWeekly = (baselineSessions / BASELINE_WINDOW_DAYS) * 7;
    const score = current7d / Math.max(baselineWeekly, MIN_BASELINE_WEEKLY_VIEWS);
    const entry = { handle, score, current7d, baselineWeekly };
    // The session floor gates surge qualification only. Keep other articles eligible for fill.
    if (current7d >= MIN_CURRENT_7D_VIEWS) {
      qualifiers.push(entry);
    } else {
      fillPool.push(entry);
    }
  }

  qualifiers.sort((a, b) => b.score - a.score);
  const ranked = qualifiers.slice(0, TOP_N);

  if (ranked.length < TOP_N) {
    fillPool.sort((a, b) => b.current7d - a.current7d);
    ranked.push(...fillPool.slice(0, TOP_N - ranked.length));
  }
  return ranked;
}

export async function computeAndWriteTrending(): Promise<TrendingEntry[]> {
  if (!STORE) throw new Error('Store identity check failed: this app acts as no store (see its boot log)');
  const { shopDomain } = STORE;
  const session = await withTimeout(
    unauthenticated.admin(shopDomain),
    15_000,
    'unauthenticated.admin',
  );
  if (!session?.admin) {
    throw new Error(`unauthenticated.admin(${shopDomain}) returned no admin client`);
  }
  const { admin } = session;

  const [current7dRows, priorBaselineRows, shopId] = await withTimeout(
    Promise.all([
      runShopifyQL(admin, QUERY_LAST_7D),
      runShopifyQL(admin, QUERY_PRIOR_BASELINE),
      getShopId(admin),
    ]),
    30_000,
    'shopifyQL+getShopId',
  );
  console.log(
    `Trending: fetched ${current7dRows.length} 7d rows, ${priorBaselineRows.length} baseline rows, shop=${shopId}`,
  );

  const handleMap = buildStoreHandleMap(loadBlogIndex(), shopDomain);
  const ranked = computeTrending(current7dRows, priorBaselineRows, handleMap);
  console.log(`Trending: ranked ${ranked.length} candidates (TOP_N=${TOP_N})`);
  if (ranked.length === 0) throw new Error('Trending: no article ranked, so the stored list stays');

  for (const entry of ranked) {
    console.log(
      `Trending: ${entry.handle} score=${entry.score.toFixed(2)} ` +
      `current7d=${entry.current7d} baselineWeekly=${entry.baselineWeekly.toFixed(1)}`,
    );
  }

  const payload = ranked.map(e => ({ handle: e.handle, score: Number(e.score.toFixed(2)) }));
  await withTimeout(writeTrendingMetafield(admin, shopId, payload), 30_000, 'writeTrendingMetafield');

  return ranked;
}

startTrendingCron();
