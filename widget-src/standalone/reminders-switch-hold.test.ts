// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  holdsPush, marked, switchHold, switchHoldTransition, type SwitchHold, type SwitchHoldEvent,
} from './reminders-switch-hold';

// US-17 AC12. The page can hold a different token, but only a marker match protects a 404.
const idle = { kind: 'idle' } as const;
const page = { kind: 'holding', onPage: true, matched: false } as const;
const stored = { kind: 'holding', onPage: false, matched: true } as const;
const both = { kind: 'holding', onPage: true, matched: true } as const;
const states = [idle, page, stored, both] as const;
const table: Record<SwitchHoldEvent, [SwitchHold, SwitchHold, SwitchHold, SwitchHold]> = {
  //             idle   page   stored both
  matched:      [stored, both, stored, both],
  missed:       [idle, page, idle, page],
  started:      [page, page, both, both],
  refusedRetry: [page, page, both, both],
  refused:      [idle, idle, idle, idle],
  enrolled:     [idle, idle, idle, idle],
  clearMarker:  [idle, page, idle, page],
  newPage:      [idle, idle, stored, stored],
};

for (const event of Object.keys(table) as SwitchHoldEvent[]) {
  states.forEach((state, i) => {
    it(`US-17 AC12: ${JSON.stringify(state)} + ${event}`, () => {
      expect(switchHoldTransition(state, event)).toEqual(table[event][i]);
    });
  });
}

const key = 'hr_reminders_switch_cancelled';
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  switchHold.send('newPage');
});

it('reads an installed marker and writes the same raw value across visits', () => {
  localStorage.setItem(key, 'test-token-old');
  expect(switchHold.read('test-token-old')).toEqual(stored);
  expect(switchHold.read('test-token-other')).toEqual(idle);
  expect(switchHold.start('test-token-old')).toBe(true);
  switchHold.send('enrolled');
  expect(localStorage.getItem(key)).toBeNull();
  expect(switchHold.start('test-token-old')).toBe(false);
  expect(localStorage.getItem(key)).toBe('test-token-old');
  switchHold.send('newPage');
  expect(switchHold.read('test-token-old')).toEqual(stored);
});

it('a refused retry leaves another tab’s replacement untouched', () => {
  localStorage.setItem(key, 'test-token-old');
  expect(switchHold.start('test-token-old')).toBe(true);
  localStorage.setItem(key, 'test-token-other');
  switchHold.send('refusedRetry');
  expect(switchHold.read('test-token-old')).toEqual(page);
  expect(switchHold.read('test-token-other')).toEqual(both);
});

it('blocked storage holds pushes across tokens on this page only and cannot protect a 404', () => {
  for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error('blocked'); });
  }
  expect(switchHold.start('test-token-old')).toBe(false);
  const hold = switchHold.read('test-token-other');
  expect(holdsPush(hold, true)).toBe(true);
  expect(holdsPush(hold, false)).toBe(false);
  expect(marked(hold)).toBe(false);
  switchHold.send('clearMarker');
  expect(switchHold.read('test-token-old')).toEqual(page);
  switchHold.send('newPage');
  expect(switchHold.read('test-token-old')).toEqual(idle);
});
