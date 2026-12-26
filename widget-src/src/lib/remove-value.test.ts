import { it, expect } from 'vitest';
import { transition, type State, type Event } from './remove-value';

const row = { ids: ['a'], body: 'shown', erase: 'stamp', opener: {} as HTMLElement };
const idle = { kind: 'idle' } as const;
const confirming = { kind: 'confirming', row } as const;
const removing = { kind: 'removing', row } as const;
const refused = { kind: 'refused', message: 'changed', opener: row.opener } as const;
const events: Event[] = [{ type: 'ask', row }, { type: 'keep' }, { type: 'confirm' }, { type: 'saved' }, { type: 'failed', message: 'changed' }];
const cases: [State, ...State[]][] = [
  [idle, confirming, idle, idle, idle, idle],
  [confirming, confirming, idle, removing, confirming, confirming],
  [removing, removing, removing, removing, idle, refused],
  [refused, refused, idle, refused, refused, refused],
];
for (const [state, ...answers] of cases) {
  it('US-04 AC12 removal from ' + state.kind, () => {
    expect(events.map(event => transition(state, event))).toEqual(answers);
  });
}
