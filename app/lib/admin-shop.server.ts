import { authenticate } from '../shopify.server';
import { refuseAppProxyRequest } from './local-first-route.server';

// Every admin loader and action must call this. A parallel child redirect can beat the parent's 404.
// POST runs only the targeted action.
export async function authenticateAdmin(request: Request) {
  // Shopify's bounce page copies the query, signature included, into Location.
  refuseAppProxyRequest(request);
  return authenticate.admin(request);
}

// Any installing shop's admin can authenticate. Set ADMIN_SHOP_DOMAIN to restrict
// irreversible actions to one shop. Unset allows any authenticated shop.
export async function authenticateOwnerAdmin(request: Request): Promise<void> {
  const { session } = await authenticateAdmin(request);
  const owner = process.env.ADMIN_SHOP_DOMAIN;
  if (owner && session?.shop !== owner) {
    throw new Response('Forbidden', { status: 403 });
  }
}
