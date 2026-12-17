import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AdminTrigger } from './AdminTrigger';

const navigation = vi.hoisted(() => vi.fn());
vi.mock('react-router', () => ({
  useNavigation: navigation,
  useSubmit: () => vi.fn(),
  useFormAction: () => '/app/trending-test',
}));

it.each([
  ['idle', undefined, undefined, false],
  ['loading', undefined, undefined, false],
  ['submitting', 'POST', '/app/other', false],
  ['submitting', 'POST', '/app/trending-test', true],
  ['loading', 'POST', '/app/trending-test', true],
] as const)('US-51 AC3: %s %s %s shows only the current job status', (state, formMethod, formAction, running) => {
  navigation.mockReturnValue({ state, formMethod, formAction });
  const html = renderToStaticMarkup(
    <AdminTrigger heading="Job" blurb="Test" idleLabel="Run" busyLabel="Busy">Previous result</AdminTrigger>,
  );
  expect(html).toContain(running ? '>Busy<' : '>Run<');
  expect(html.includes('disabled="true"')).toBe(running);
  expect(html.includes('Previous result')).toBe(!running);
});
