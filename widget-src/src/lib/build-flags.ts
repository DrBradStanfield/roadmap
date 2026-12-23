// True on Shopify v2 and Pages, false in the production widget. "Connected" means storage only.
// The plan stays client-side without legacy sign-in sync. Chat sends it as context.
export const LOCAL_FIRST = import.meta.env.VITE_LOCAL_FIRST === 'true';
// True only on Shopify v2 for app-proxy features. Pages has no server.
export const SHOPIFY_SURFACE = import.meta.env.VITE_SHOPIFY_SURFACE === 'true';
