import { expect, it } from 'vitest';
import { ready, transition } from './watch-retry';

it.each([
  { provider: 'google-drive', delays: [3000, 6000, 12000, 24000, 48000, 60000, 60000] },
  { provider: 'dropbox', delays: [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000] },
] as const)('US-34 AC1a, AC1b: $provider retries until a poll succeeds', ({ provider, delays }) => {
  let state = transition(ready, 'success');
  expect(state).toEqual({ phase: 'ready', ms: 0 });
  for (const ms of delays) {
    state = transition(state, { failed: provider });
    expect(state).toEqual({ phase: 'retry', ms });
  }
  state = transition(state, 'success');
  expect(state).toEqual({ phase: 'ready', ms: 0 });
  expect(transition(state, { failed: provider }).ms).toBe(delays[0]);
});
