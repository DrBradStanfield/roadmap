// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { RECORDS, show } from './HealthTool.my-health.test-helpers';

vi.mock('../lib/inbox-slot', () => ({ InboxSlot: ({ place }: { place: string }) => <i data-inbox={place}/> }));

it('US-82 AC12 keeps the question off a phone page hidden behind the Chat tab', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {} }));
  const view = await show(RECORDS['a man of 66 who will screen, PSA 6.5, a former smoker']);
  const plan = () => view.container.querySelector('[data-inbox=plan]');
  expect(plan()).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));
  expect(plan()).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'My health' }));
  expect(plan()).toBeTruthy();
});
