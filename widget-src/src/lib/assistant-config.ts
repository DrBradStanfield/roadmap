// Both Shopify stores load the same extension bundle, so the assistant name can't be hardcoded.

import { DEFAULT_ASSISTANT_NAME } from './host-page';

let assistantName = DEFAULT_ASSISTANT_NAME;

export function setAssistantName(name: string): void {
  assistantName = name;
}

export function getAssistantName(): string {
  return assistantName;
}

export function resolveChatArticle(pathname: string): string | null {
  return pathname.match(/\/blogs\/[^/]+\/([a-z0-9-]+)\/?$/)?.[1] ?? null;
}

// Never persist the "Save as PDF" email gate setting. It belongs to the page, not the user.
let skipEmailGate = false;

export function setSkipEmailGate(skip: boolean): void {
  skipEmailGate = skip;
}

export function getSkipEmailGate(): boolean {
  return skipEmailGate;
}
