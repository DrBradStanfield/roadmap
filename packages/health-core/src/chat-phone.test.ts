import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { chatFollow, phoneTurn, type FollowEvent, type PhoneTurn, type TurnEvent } from './chat-phone';

function grid<S, E>(states: S[], events: E[], step: (state: S, event: E) => S) {
  const cases = states.flatMap(state => events.map(event => ({ state, event, next: step(state, event) })));
  return '[\n' + cases.map(row => JSON.stringify(row)).join(',\n') + '\n]\n';
}

it('US-83: every phone turn and reply before, at and after its number', async () => {
  const phases: PhoneTurn['phase'][] = ['idle', 'sending', 'streaming', 'answered', 'orphaned'];
  const events: TurnEvent[] = [{ type: 'send' }, { type: 'stop' }, { type: 'erase' }];
  for (const type of ['delta', 'answered', 'done', 'failed'] as const) {
    for (const turn of [1, 2, 3]) events.push({ type, turn });
  }
  const rows = grid(phases.map(phase => ({ phase, turn: 2 })), events, phoneTurn);
  await expect(rows).toMatchFileSnapshot('./__fixtures__/chat-phone-turn-cases.json');
});

it('US-83: both follow states on either side of each boundary', async () => {
  const events: FollowEvent[] = [{ type: 'toLatest' }];
  for (const type of ['up', 'down', 'none'] as const) {
    for (const fromEnd of [-40, 0, 1, 1.5, 2, 30, 99, 100, 400]) events.push({ type, fromEnd });
  }
  await expect(grid(['following', 'reading'], events, chatFollow)).toMatchFileSnapshot('./__fixtures__/chat-follow-cases.json');
});

it('pins both native replays to the committed tables', () => {
  const source = (path: string) => readFileSync(join(__dirname, '../../..', path), 'utf8');
  const kotlin = source('android/app/src/test/kotlin/com/drstanfield/healthroadmap/chat/ChatTableTest.kt');
  for (const name of ['phone-turn', 'follow', 'thread-read']) {
    const swift = name === 'thread-read' ? 'ChatThreadReadTableTests' : 'ChatPhoneTableTests';
    const data = readFileSync(join(__dirname, `__fixtures__/chat-${name}-cases.json`));
    const hash = createHash('sha256').update(data).digest('hex');
    expect(source(`ios/HealthRoadmapTests/${swift}.swift`)).toContain(`"${hash}"`);
    expect(kotlin).toContain(`"${hash}"`);
  }
});
