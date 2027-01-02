
import * as Sentry from '@sentry/react-router';
import { authenticate, type AdminApiContext } from '../shopify.server';
import { getOrCreateSupabaseUser } from './supabase-identity.server';
import { createUserClient } from './supabase-client.server';
import { verifyAppProxySignature } from './local-first-route.server';
import { safeErrorFields } from './safe-error-fields.server';

// Do not trust the customer ID unless our signature check passes.
// It must reject duplicate Shopify parameters regardless of library version.
export function getCustomerId(request: Request): string | null {
  if (!verifyAppProxySignature(request)) return null;
  const id = new URL(request.url).searchParams.get('logged_in_customer_id');
  return id && /^\d+$/.test(id) ? id : null;
}

// Fixed words only. Never add the customer id or the error.
function reportCustomerLookup(reason: 'lookup_failed' | 'no_shop_session'): void {
  Sentry.captureMessage('Signed-in customer lookup failed', { level: 'warning', tags: { feature: 'customer_lookup', reason } });
}

export async function getCustomerInfo(
  admin: AdminApiContext,
  customerId: string,
): Promise<{ email: string; firstName: string | null; lastName: string | null } | null> {
  try {
    const response = await admin.graphql(`
      query getCustomer($id: ID!) {
        customer(id: $id) {
          email
          firstName
          lastName
        }
      }
    `, { variables: { id: `gid://shopify/Customer/${customerId}` } });
    const result = await response.json();
    const customer = result?.data?.customer;
    if (!customer?.email) return null;
    return {
      email: customer.email,
      firstName: customer.firstName || null,
      lastName: customer.lastName || null,
    };
  } catch (error) {
    console.error('Error looking up customer info:', safeErrorFields(error));
    reportCustomerLookup('lookup_failed');
    return null;
  }
}

export async function getAuthenticatedUser(request: Request) {
  const { admin } = await authenticate.public.appProxy(request);

  const customerId = getCustomerId(request);
  if (!customerId) return null;

  if (!admin) reportCustomerLookup('no_shop_session');
  const customerInfo = admin ? await getCustomerInfo(admin, customerId) : null;
  if (!customerInfo) return null;

  const userId = await getOrCreateSupabaseUser(
    customerId, customerInfo.email, customerInfo.firstName, customerInfo.lastName,
  );
  if (!userId) return null; // An unproven link answers as a guest.
  return { userId, customerId, client: createUserClient(userId), admin };
}

const UUID_REGEX = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}


export async function getCustomerOrders(
  admin: AdminApiContext,
  customerId: string,
): Promise<string> {
  try {
    const response = await admin.graphql(`
      query getCustomerOrders($id: ID!) {
        customer(id: $id) {
          orders(first: 5, sortKey: CREATED_AT, reverse: true) {
            edges {
              node {
                name
                createdAt
                displayFulfillmentStatus
                totalPriceSet { shopMoney { amount currencyCode } }
                lineItems(first: 10) {
                  edges {
                    node { title quantity }
                  }
                }
                fulfillments {
                  status
                  trackingInfo { url number company }
                }
              }
            }
          }
        }
      }
    `, { variables: { id: `gid://shopify/Customer/${customerId}` } });
    // The library throws on GraphQL errors, so its body type has no `errors`.
    const result: Awaited<ReturnType<typeof response.json>> & { errors?: { extensions?: unknown } | { extensions?: unknown }[] } = await response.json();
    const edges = result?.data?.customer?.orders?.edges;
    if (result?.errors) console.error('Order GraphQL errors:', [result.errors].flat().map((e) => safeErrorFields(e?.extensions)));
    if (!edges?.length) return '';

    const lines: string[] = [];
    for (const { node: order } of edges) {
      const date = new Date(order.createdAt).toLocaleDateString('en-US', {
        year: 'numeric', month: 'short', day: 'numeric',
      });
      const money = order.totalPriceSet?.shopMoney;
      const total = money ? `$${parseFloat(money.amount).toFixed(2)} ${money.currencyCode}` : '';
      const items = order.lineItems?.edges
        ?.map((e: { node: { title: string; quantity: number } }) => `${e.node.title} ×${e.node.quantity}`)
        .join(', ') ?? '';
      const tracking: string[] = [];
      for (const f of order.fulfillments ?? []) {
        for (const t of f.trackingInfo ?? []) {
          if (t.url) tracking.push(`${t.company || 'Tracking'}: ${t.url}`);
        }
      }

      lines.push(`Order ${order.name} (${date}) — ${total}`);
      lines.push(`  Status: ${order.displayFulfillmentStatus || 'UNFULFILLED'}`);
      lines.push(`  Items: ${items}`);
      if (tracking.length) lines.push(`  Tracking: ${tracking.join(', ')}`);
      lines.push('');
    }
    return lines.join('\n');
  } catch (error) {
    console.error('Error fetching customer orders:', safeErrorFields(error));
    Sentry.captureException(error, { tags: { feature: 'customer_orders_chat' } });
    return '';
  }
}
