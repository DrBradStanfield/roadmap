import { getAssistantName } from '../lib/assistant-config';
import type { ChatSurface } from '../lib/host-page';

// `heading` is the inline panel's column heading. The pop-up has none.
const SURFACE_COPY = {
  doctor: {
    label: 'Health by Dr Brad Chat',
    title: 'Discuss your health',
    heading: 'Ask about your health',
    subtitle: 'Answers use your record & the guidelines above',
    empty: 'Ask about your saved record, what a test measures, or what the guidelines and the research say. For your own results, talk to your doctor.',
  },
  // The brand store has no plan, so its chat names products.
  // Read the metafield-set assistant name at render, not import.
  brand: {
    get label() { return `${getAssistantName()} chat`; },
    get title() { return `Ask ${getAssistantName()}`; },
    heading: 'Ask about our products',
    subtitle: 'Products, ingredients, and the research behind them',
    empty: "Ask what's in a product, how to take it, or what the evidence says about an ingredient. For orders and subscriptions, sign in to your account.",
  },
};

// Both panels use the `data-surface` their Liquid block emits.
export function chatCopy(surface: ChatSurface = 'doctor') {
  return SURFACE_COPY[surface];
}
