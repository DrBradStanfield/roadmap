/**
 * The host-page contract (US-15 AC93): the data attributes the theme
 * extension's Liquid blocks write on each bundle's root element, and how a
 * bundle reads them. Every bundle reads its root through this module only.
 *
 * Liquid cannot import this file, so the blocks repeat the names and defaults:
 * blocks/app-block.liquid (#health-tool-root), blocks/chat-embed.liquid
 * (#health-chat-root), blocks/chatbot-embed.liquid (#health-chatbot-embed-root),
 * and the single-topic blocks (.hr-widget): blocks/waist-to-height.liquid,
 * blocks/blood-pressure.liquid.
 * host-page.test.ts reads those files and fails when they drift from here.
 */

/** Each bundle's root element id. */
export const HOST_ROOT = {
  tool: 'health-tool-root',
  siteChat: 'health-chat-root',
  chatbotEmbed: 'health-chatbot-embed-root',
} as const;

/** Each attribute a bundle reads, as the Liquid writes it, keyed by its
 *  `dataset` name (host-page.test.ts checks each key matches its attribute). */
export const HOST_ATTR = {
  assistantName: 'data-assistant-name',
  surface: 'data-surface',
  skipEmailGate: 'data-skip-email-gate',
  country: 'data-country',
  uploadUrl: 'data-upload-url',
  loggedIn: 'data-logged-in',
  fabLabel: 'data-fab-label',
  productTitle: 'data-product-title',
  widget: 'data-widget',
  nextUrl: 'data-next-url',
  nextLabel: 'data-next-label',
} as const;

/** A chat root the first time any run of the chat bundle asks for it, else null
 *  (US-15 AC97: a page with both chat blocks runs the one bundle twice). */
export function claimRoot(id: string): HTMLElement | null {
  const root = document.getElementById(id);
  if (!root || root.dataset.chatMounted) return null;
  root.dataset.chatMounted = 'true';
  return root;
}

/** The single-topic blocks (US-74 AC8): one per topic, many per page. */
export const WIDGET_BLOCK_SELECTOR = `.hr-widget[${HOST_ATTR.widget}]`;

/** The chat's name when the shop sets none (the education store). */
export const DEFAULT_ASSISTANT_NAME = 'Brad AI';
/** The site chat's bubble label when the block setting is empty. */
export const DEFAULT_FAB_LABEL = 'Need help? Ask here';

/** Which store the chat speaks for (US-15 AC12). */
export type ChatSurface = 'doctor' | 'brand';

const read = (root: HTMLElement | null, key: keyof typeof HOST_ATTR): string | undefined =>
  root?.dataset[key];

/** The shop's assistant name, or the default when absent or blank. */
export function resolveAssistantName(root: HTMLElement | null): string {
  const value = read(root, 'assistantName')?.trim();
  return value ? value : DEFAULT_ASSISTANT_NAME;
}

/** `brand` only for the literal "brand"; anything else is `doctor`. */
export function resolveChatSurface(root: HTMLElement | null): ChatSurface {
  return read(root, 'surface')?.trim() === 'brand' ? 'brand' : 'doctor';
}

/** US-44: only the literal "true" skips the email box. */
export function resolveSkipEmailGate(root: HTMLElement | null): boolean {
  return read(root, 'skipEmailGate')?.trim() === 'true';
}

/** US-61 AC5: a two-letter market code, else no country. */
export function resolveMarketCountry(root: HTMLElement | null): string | null {
  const value = read(root, 'country')?.trim().toUpperCase();
  return value && /^[A-Z]{2}$/.test(value) ? value : null;
}

/** The upload bundle's URL (health-upload.js), absent off the Shopify build. */
export function resolveUploadUrl(root: HTMLElement | null): string | undefined {
  return read(root, 'uploadUrl');
}

export function resolveLoggedIn(root: HTMLElement | null): boolean {
  return read(root, 'loggedIn') === 'true';
}

/** The site chat's bubble label: the product's question on a product page. */
export function resolveFabLabel(root: HTMLElement | null): string {
  const productTitle = read(root, 'productTitle');
  return productTitle ? `Questions about ${productTitle}?` : (read(root, 'fabLabel') || DEFAULT_FAB_LABEL);
}

/** A single-topic block's topic, as written (src/widgets/router.tsx routes it). */
export function resolveWidgetTopic(root: HTMLElement | null): string | undefined {
  return read(root, 'widget');
}

/** The block's next-page link setting, as written (may be empty). */
export function resolveNextUrl(root: HTMLElement | null): string | undefined {
  return read(root, 'nextUrl');
}

/** The block's next-page label setting, as written (may be empty). */
export function resolveNextLabel(root: HTMLElement | null): string | undefined {
  return read(root, 'nextLabel');
}
