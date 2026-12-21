// US-80 AC17: `supplement_ticked` says a visitor ticked a row of the suggested supplement list. It is the name alone:
// a row, a product or a count tied to the visitor id would say what that visitor takes, so the server refuses any key.
import { describe, it, expect, vi } from 'vitest';
import { PER_ACTION_EVENT_NAMES, PRODUCT_EVENT_NAMES, SERVER_ONLY_EVENT_NAMES } from '../../packages/health-core/src/product-events';
import { parseProductEvent } from './product-events.server';

vi.mock('@sentry/react-router', () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: vi.fn(() => ({ insert: vi.fn(async () => ({ error: null })) })) })),
}));

const VISITOR = '5f0e3e9a-6c1f-4b1a-9a3e-2d4c8b7a6f5e';
const event = (metadata?: object) => ({ eventName: 'supplement_ticked', visitorId: VISITOR, ...(metadata ? { metadata } : {}) });

describe('supplement_ticked (US-80 AC17)', () => {
  it('is a browser event, counted once per tab', () => {
    expect(PRODUCT_EVENT_NAMES).toContain('supplement_ticked');
    expect(SERVER_ONLY_EVENT_NAMES as readonly string[]).not.toContain('supplement_ticked');
    expect(PER_ACTION_EVENT_NAMES as readonly string[]).not.toContain('supplement_ticked');
  });

  it('takes the name alone', () => {
    expect(parseProductEvent(event())).toEqual(event());
  });

  it('refuses any key', () => {
    for (const metadata of [
      { product: 'microvitamin_plus' },
      { key: 'creatine' },
      { id: 'supplement-creatine' },
      { count: 1 },
      { placement: 'supplements' },
      { name: 'Creatine' },
    ]) {
      expect(parseProductEvent(event(metadata)), JSON.stringify(metadata)).toBeNull();
    }
  });
});
