// Liquid cannot import this file, so the blocks repeat the names and defaults.

export const HOST_ROOT = {
  tool: 'health-tool-root',
  siteChat: 'health-chat-root',
  chatbotEmbed: 'health-chatbot-embed-root',
} as const;

// Keys are dataset names. Values are the attributes Liquid writes.
export const HOST_ATTR = {
  assistantName: 'data-assistant-name',
  surface: 'data-surface',
  skipEmailGate: 'data-skip-email-gate',
  country: 'data-country',
  loggedIn: 'data-logged-in',
  fabLabel: 'data-fab-label',
  productTitle: 'data-product-title',
  widget: 'data-widget',
  nextUrl: 'data-next-url',
  nextLabel: 'data-next-label',
} as const;

// Our own screens on a page that also holds the shop theme's. A portal leaves the root, so it carries the
// Clarity mask (clarity-masking.test.tsx), and the theme blocks write the mask too.
export const OWN_SCREEN = `#${HOST_ROOT.tool}, [data-clarity-mask="true"]`;

export function claimRoot(id: string): HTMLElement | null {
  const root = document.getElementById(id);
  if (!root || root.dataset.chatMounted) return null;
  root.dataset.chatMounted = 'true';
  return root;
}

export const WIDGET_BLOCK_SELECTOR = `.hr-widget[${HOST_ATTR.widget}]`;

export const DEFAULT_ASSISTANT_NAME = 'Brad AI';
export const DEFAULT_FAB_LABEL = 'Need help? Ask here';

// Which store the chat speaks for.
export type ChatSurface = 'doctor' | 'brand';

const read = (root: HTMLElement | null, key: keyof typeof HOST_ATTR): string | undefined =>
  root?.dataset[key];

export function resolveAssistantName(root: HTMLElement | null): string {
  const value = read(root, 'assistantName')?.trim();
  return value ? value : DEFAULT_ASSISTANT_NAME;
}

export function resolveChatSurface(root: HTMLElement | null): ChatSurface {
  return read(root, 'surface')?.trim() === 'brand' ? 'brand' : 'doctor';
}

export function resolveSkipEmailGate(root: HTMLElement | null): boolean {
  return read(root, 'skipEmailGate')?.trim() === 'true';
}

export function resolveMarketCountry(root: HTMLElement | null): string | null {
  const value = read(root, 'country')?.trim().toUpperCase();
  return value && /^[A-Z]{2}$/.test(value) ? value : null;
}

export function resolveLoggedIn(root: HTMLElement | null): boolean {
  return read(root, 'loggedIn') === 'true';
}

export function resolveFabLabel(root: HTMLElement | null): string {
  const productTitle = read(root, 'productTitle');
  return productTitle ? `Questions about ${productTitle}?` : (read(root, 'fabLabel') || DEFAULT_FAB_LABEL);
}

export function resolveWidgetTopic(root: HTMLElement | null): string | undefined {
  return read(root, 'widget');
}

export function resolveNextUrl(root: HTMLElement | null): string | undefined {
  return read(root, 'nextUrl');
}

export function resolveNextLabel(root: HTMLElement | null): string | undefined {
  return read(root, 'nextLabel');
}
