/**
 * Per-store assistant display name (e.g. "Brad AI" vs "MicroVitamin").
 *
 * Both Shopify stores (education + commerce) load the SAME extension bundle, so
 * the chatbot's display name can't be hardcoded. Each store's widget/chat root
 * element carries a `data-assistant-name` attribute, populated from a shop
 * metafield (`health_roadmap.chat_assistant_name`) in the Liquid block. At boot,
 * each entry reads that attribute via `resolveAssistantName(rootEl)` (host-page.ts,
 * the one reader of the host page's attributes) and stores
 * it here as a module-level value; `ChatMessageBubble` reads it back with
 * `getAssistantName()`. No prop-drilling, no context.
 *
 * Defaults to "Brad AI" when no attribute/metafield is set (the education store).
 */

import { DEFAULT_ASSISTANT_NAME } from './host-page';

let assistantName = DEFAULT_ASSISTANT_NAME;

/** Set the active assistant name at boot (typically from `resolveAssistantName`). */
export function setAssistantName(name: string): void {
  assistantName = name;
}

/** The active assistant name. Defaults to "Brad AI" until a boot entry sets it. */
export function getAssistantName(): string {
  return assistantName;
}

/**
 * US-50 AC14: the blog post the site chat is open on, the last segment of a
 * /blogs/<blog>/<handle> path, else null. The site chat passes it to its chat,
 * which sends it as `articleHandle`, so the server keeps that post beside its
 * topic master. The store's chat surface (US-15 AC12) is passed the same way,
 * per mount: the bubble and the embedded panel share one bundle (US-15 AC97).
 */
export function resolveChatArticle(pathname: string): string | null {
  return pathname.match(/\/blogs\/[^/]+\/([a-z0-9-]+)\/?$/)?.[1] ?? null;
}

/**
 * US-44: skip the email box before "Save as PDF". Read from the tool root's
 * `data-skip-email-gate`, set by the app block's `skip_email_gate` checkbox
 * (on only for the /pages/start funnel page). Only the literal "true" turns it
 * on, so a missing attribute or an unset setting keeps today's gate. Never
 * persisted: it is a property of the page, not of the user.
 */
let skipEmailGate = false;

export function setSkipEmailGate(skip: boolean): void {
  skipEmailGate = skip;
}

export function getSkipEmailGate(): boolean {
  return skipEmailGate;
}
