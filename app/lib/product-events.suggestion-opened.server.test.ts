// US-73 AC18: `suggestion_opened` counts each opening of a suggestion card on My health. Its metadata is the card's
// category, a closed word, and nothing else: never a title, an id or a value.
import { describe, it, expect, vi } from 'vitest';
import { PER_ACTION_EVENT_NAMES, PRODUCT_EVENT_NAMES, SERVER_ONLY_EVENT_NAMES, SUGGESTION_CATEGORIES } from '../../packages/health-core/src/product-events';
import { parseProductEvent } from './product-events.server';

vi.mock('@sentry/react-router', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: vi.fn(() => ({ insert: vi.fn(async () => ({ error: null })) })) })),
}));

const VISITOR = '5f0e3e9a-6c1f-4b1a-9a3e-2d4c8b7a6f5e';
const event = (metadata?: object) => ({ eventName: 'suggestion_opened', visitorId: VISITOR, ...(metadata ? { metadata } : {}) });

describe('suggestion_opened (US-73 AC18)', () => {
  it('is a browser event counted on every opening', () => {
    expect(PRODUCT_EVENT_NAMES).toContain('suggestion_opened');
    expect(SERVER_ONLY_EVENT_NAMES as readonly string[]).not.toContain('suggestion_opened');
    expect(PER_ACTION_EVENT_NAMES as readonly string[]).toContain('suggestion_opened');
  });

  it('takes each category', () => {
    for (const category of SUGGESTION_CATEGORIES) expect(parseProductEvent(event({ category }))).toEqual(event({ category }));
  });

  it('refuses another word, a title or id beside it, any other key, and a row without its category', () => {
    for (const metadata of [
      { category: 'statin' },
      { category: 'skin', title: 'Daily moisturizer with ceramides' },
      { category: 'medication', id: 'statin-consider' },
      { category: 'nutrition', product: 'sleep' },
      { category: 'bloodwork', ldl: 4.9 },
      {},
    ]) {
      expect(parseProductEvent(event(metadata)), JSON.stringify(metadata)).toBeNull();
    }
    expect(parseProductEvent(event())).toBeNull();
  });

  it('keeps its category off every other event', () => {
    expect(parseProductEvent({ eventName: 'upload_labs_opened', visitorId: VISITOR, metadata: { placement: 'weight', category: 'skin' } })).toBeNull();
  });
});
