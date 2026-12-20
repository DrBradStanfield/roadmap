// US-73 AC18: `suggestion_opened` says a visitor opened a suggestion card on My health. It is the name alone:
// a card's category, title or id can hint at a health state, so the server refuses any key on it.
import { describe, it, expect, vi } from 'vitest';
import { PER_ACTION_EVENT_NAMES, PRODUCT_EVENT_NAMES, SERVER_ONLY_EVENT_NAMES } from '../../packages/health-core/src/product-events';
import { parseProductEvent } from './product-events.server';

vi.mock('@sentry/react-router', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: vi.fn(() => ({ insert: vi.fn(async () => ({ error: null })) })) })),
}));

const VISITOR = '5f0e3e9a-6c1f-4b1a-9a3e-2d4c8b7a6f5e';
const event = (metadata?: object) => ({ eventName: 'suggestion_opened', visitorId: VISITOR, ...(metadata ? { metadata } : {}) });

describe('suggestion_opened (US-73 AC18)', () => {
  it('is a browser event, counted once per tab', () => {
    expect(PRODUCT_EVENT_NAMES).toContain('suggestion_opened');
    expect(SERVER_ONLY_EVENT_NAMES as readonly string[]).not.toContain('suggestion_opened');
    expect(PER_ACTION_EVENT_NAMES as readonly string[]).not.toContain('suggestion_opened');
  });

  it('takes the name alone', () => {
    expect(parseProductEvent(event())).toEqual(event());
  });

  it('refuses any key', () => {
    for (const metadata of [
      { category: 'skin' },
      { title: 'Daily moisturizer with ceramides' },
      { id: 'statin-consider' },
      { product: 'sleep' },
      { placement: 'weight' },
      { count: 1 },
      { ldl: 4.9 },
    ]) {
      expect(parseProductEvent(event(metadata)), JSON.stringify(metadata)).toBeNull();
    }
  });
});
