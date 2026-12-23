/**
 * US-52 AC23: the chat turn's case table a native port replays (iPhone:
 * ios/HealthRoadmapTests/ChatTurnTableTests.swift, port ios/HealthRoadmap/Chat/ChatTurn.swift).
 * The table (`__fixtures__/chat-turn-cases.json`) is written by hand from chat-turn.ts's rules
 * (`send`, `turnStep`, `eraseShown`), not generated: this test places each of its states and
 * events into a ChatState and ChatEvents, steps the reference, reads the turn back, and requires
 * the reference to answer every case as the table says. A disagreement is a finding, never a
 * row to rewrite until it passes.
 *
 * The grid is the reference's `Turn` union (idle, sending, streaming, orphaned) by the events
 * that move it: a send, a streamed delta, a reply, a failure (each for an older, the current and
 * a newer turn number) and an erase. Every other ChatEvent leaves the turn as it is; the last
 * test proves it for each placed state, so the grid is the whole of the turn's movement.
 *
 * Encoding (the port's names): a state is {phase, turn}, where an idle state's `turn` is the last
 * number minted (`seq.turn`); an event is {type: send} | {type: delta|done|failed, turn} | {type: erase}.
 * The port leaves out what the iPhone keeps elsewhere: the streamed words (its transcript), the
 * chat the turn was asked under (the iPhone locks History and New chat while a turn runs) and who
 * erased (`by`: the phone treats both alike, so both must answer alike here).
 *
 * After a change to the reference or the table: check the Swift port against each changed case,
 * then set `tableSHA256` in ChatTurnTableTests.swift to `shasum -a 256` of the table (and
 * `portedCases` if the grid grew), and run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initialChatState, transition, type ChatEvent, type ChatState, type Msg } from './chat-turn';

type Phase = 'idle' | 'sending' | 'streaming' | 'orphaned';
type PortState = { phase: Phase; turn: number };
type PortEvent = { type: 'send' } | { type: 'delta' | 'done' | 'failed'; turn: number } | { type: 'erase' };
interface Table { reference: string; states: PortState[]; events: PortEvent[]; cases: { state: PortState; event: PortEvent; next: PortState }[] }

const FILE = join(__dirname, '__fixtures__/chat-turn-cases.json');
const table = JSON.parse(readFileSync(FILE, 'utf8')) as Table;
const NOW = '2026-12-11T00:00:00.000Z';

/** The port's state as ChatStates: thread c1 on screen. An orphaned turn is placed twice, erased by this tab and by another. */
function toChats(p: PortState): ChatState[] {
  const base = initialChatState({ erase: 'e0', moving: 'none', opened: { id: 'c1', messages: [] } });
  const seq = { ...base.seq, turn: p.turn };
  const asked = { key: 'thread:c1' as const, erase: 'e0' };
  const question: Msg = { id: `temp-n${p.turn}`, role: 'user', content: 'q', createdAt: NOW };
  const flight = { turn: p.turn, nonce: `n${p.turn}`, asked, convId: 'c1', question, before: [] };
  switch (p.phase) {
    case 'idle': return [{ ...base, seq }];
    case 'sending': return [{ ...base, seq, messages: [question], turn: { phase: 'sending', ...flight } }];
    case 'streaming':
      return [{ ...base, seq, messages: [question], turn: { phase: 'streaming', ...flight, pending: { thinking: '', sources: [], text: 'a', status: '' } } }];
    case 'orphaned': {
      // As an erase leaves it: the new erase shown, the chat emptied, its id gone.
      const erased: ChatState = { ...base, seq, erase: { shown: 'e1', moving: 'none' }, shown: { ...base.shown, id: null }, conversations: [] };
      return (['own', 'remote'] as const).map((by) => ({ ...erased, turn: { phase: 'orphaned', turn: p.turn, asked, by } }));
    }
  }
}

/** The reference events each port event stands for; every one must answer alike. */
function toChatEvents(e: PortEvent): ChatEvent[] {
  switch (e.type) {
    case 'send': return [{ type: 'send', text: 'q', online: true, othersBusy: false, now: NOW, nonce: 'n-next' }];
    case 'delta':
      return [
        { type: 'delta', turn: e.turn, delta: { type: 'text', text: 'a' } }, { type: 'delta', turn: e.turn, delta: { type: 'thinking', text: 't' } },
        { type: 'delta', turn: e.turn, delta: { type: 'status', text: 's' } }, { type: 'delta', turn: e.turn, delta: { type: 'sources', titles: ['x'] } },
      ];
    case 'done': return [{ type: 'done', turn: e.turn, result: { conversationId: 'c1', messageId: 'r1', content: 'a' }, now: NOW }];
    case 'failed': return [true, false].map((boxEmpty) => ({ type: 'failed', turn: e.turn, message: 'm', boxEmpty }));
    case 'erase': return (['own', 'remote'] as const).map((by) => ({ type: 'erase-shown', erase: 'e9', by }));
  }
}

function fromChat(s: ChatState): PortState {
  return s.turn.phase === 'idle' ? { phase: 'idle', turn: s.seq.turn } : { phase: s.turn.phase, turn: s.turn.turn };
}

/** Every ChatEvent outside the grid, from each placed state: none may move the turn. */
const OTHER_EVENTS: ChatEvent[] = [
  { type: 'open-thread', id: 'c2' }, { type: 'new-chat' }, { type: 'mirror-new' },
  { type: 'mirror-state', payload: { conversations: [], activeConversationId: 'c2', messages: [], error: null } },
  { type: 'mirror-state', payload: { conversations: [], activeConversationId: null, messages: [], error: null, loaded: false } },
  { type: 'thread-gone', id: 'c1', tell: true }, { type: 'erase-state', moving: 'own' }, { type: 'erase-state', moving: 'none' },
  { type: 'list-wanted', guest: true }, { type: 'list-landed', read: 0, conversations: [] },
  { type: 'load-landed', opening: 0, id: 'c1', turns: null }, { type: 'load-failed', opening: 0, id: 'c1' },
  { type: 'history-settled', changes: [{ id: 'r1', state: 'saved' }] }, { type: 'dismiss' },
];

describe('US-52 AC23: the chat turn table, checked against chat-turn', () => {
  it('is the whole state-by-event grid, each case once', () => {
    expect(table.cases).toHaveLength(table.states.length * table.events.length);
    const keys = table.cases.map((c) => JSON.stringify([c.state, c.event]));
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of table.cases) {
      expect(table.states).toContainEqual(c.state);
      expect(table.events).toContainEqual(c.event);
    }
  });

  it('places and reads back every state unchanged', () => {
    for (const state of table.states) for (const chat of toChats(state)) expect(fromChat(chat)).toEqual(state);
  });

  it('the reference answers every case as the table says', () => {
    for (const c of table.cases) {
      for (const chat of toChats(c.state)) {
        for (const e of toChatEvents(c.event)) {
          expect(fromChat(transition(chat, e).state), `${JSON.stringify(c.state)} + ${JSON.stringify(e)}`).toEqual(c.next);
        }
      }
    }
  });

  it('no event outside the grid moves the turn', () => {
    for (const state of table.states) {
      for (const chat of toChats(state)) {
        for (const e of OTHER_EVENTS) expect(fromChat(transition(chat, e).state), `${JSON.stringify(state)} + ${e.type}`).toEqual(state);
      }
    }
  });

  it('matches the hash the Swift port was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(FILE)).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/ChatTurnTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift port against each changed case, then update tableSHA256').toBe(hash);
  });
});
