import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// US-15 AC94 (H424): the router harness sends the router the turn production's router reads (AC75).
// Production's side runs for real (classifyTurn, routeQuery); only its model transport is faked, so
// the text it sends is the one a live turn sends. No network, no real key.
const fake = vi.hoisted(() => ({ ref: null as null | import('../app/lib/chat-router-history.test-helpers').ModelFake }));
vi.mock('../app/lib/anthropic.server', async (original) => {
  const real = await original<typeof import('../app/lib/anthropic.server')>();
  const { modelFake } = await import('../app/lib/chat-router-history.test-helpers');
  fake.ref = modelFake();
  return { ...real, callAnthropicWithUsage: (b: Record<string, unknown>, p: string) => fake.ref!.call(b, p) };
});

import { classifyTurn } from '../app/lib/chat-router-stage.server';
import { routeQuery } from '../app/lib/chat-router.server';
import { routerUserText } from './chatbot-surfaces';
import { REPO_ROOT } from './test-helpers';
import { runHarness, textReply } from './test-chatbot-matching-inprocess';

type Turn = { role: 'user' | 'assistant'; content: string };

/** The router text production sends for this question after these turns. */
async function productionText(query: string, history: Turn[]): Promise<string> {
  fake.ref!.reset();
  const { turn } = await classifyTurn(query, history, 'CHAT');
  await routeQuery(turn.current, turn.first, turn.recent, 'CHAT');
  const sent = fake.ref!.sent('router');
  expect(sent).toHaveLength(1);
  return sent[0];
}

type Fixture = { query: string; category: string; history: Turn[] };
const FIXTURES = (JSON.parse(readFileSync(join(REPO_ROOT, 'tools/test-queries.json'), 'utf-8')) as Array<Partial<Fixture>>)
  .filter((q): q is Fixture => Array.isArray(q.history));
const pair = (u: string, a = 'An answer.'): Turn[] => [{ role: 'user', content: u }, { role: 'assistant', content: a }];

describe('the harness router turn is production\'s (US-15 AC94)', () => {
  beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });

  it('covers the conversation-context fixtures, none of them pending', () => {
    const all = JSON.parse(readFileSync(join(REPO_ROOT, 'tools/test-queries.json'), 'utf-8')) as Array<{ category: string; pending?: string }>;
    const context = all.filter(q => q.category === 'conversation-context' && 'history' in q);
    expect(context.length).toBeGreaterThanOrEqual(2);
    expect(context.filter(q => q.pending)).toEqual([]);
    expect(FIXTURES.length).toBeGreaterThanOrEqual(context.length);
  });

  it.each([
    ...FIXTURES.map((q, i) => [`fixture ${i + 1} (${q.category})`, q.query, q.history] as const),
    ['a first turn', 'Does zinc help colds?', []],
    ['control characters', 'Tell\nme\tmore\u0007', pair('What about\r\nzinc?')],
    ['a 2,500-character turn', 'And the dose?', pair('z'.repeat(2500))],
    ['five user turns', 'Any others?', ['one', 'two', 'three', 'four', 'five'].flatMap(u => pair(u))],
  ] as const)('%s', async (_name, query, history) => {
    expect(routerUserText(query, [...history])).toBe(await productionText(query, [...history]));
  });

  it('an offline harness run sends that text on a history fixture\'s router call', async () => {
    const history = pair('What supplements should I take?');
    const expected = await productionText('Any others?', history);
    const routerTexts: string[] = [];
    const run = await runHarness(['--category', 'h424', '--runs', '1'], {
      fixtures: [{ query: 'Any others?', expected: [], category: 'h424', history }],
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init.body));
        routerTexts.push(body.messages[0].content);
        return textReply('{"handles": []}');
      },
    });
    // The warm-up call first ("Current query: health"), then the fixture's.
    expect(routerTexts, run.err).toEqual(['Current query: health', expected]);
    expect(expected).toContain('First: What supplements should I take?');
  }, 60_000);
});
