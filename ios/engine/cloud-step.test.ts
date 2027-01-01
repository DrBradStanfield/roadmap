import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PhoneFileAdapter } from './cloud-adapters';
import { cloudStepJson, placeName } from './cloud-step';
import { DOORS } from './contract';
import { setPlace } from './place';

const table = (name: string) => JSON.parse(readFileSync(join(__dirname, `../../packages/health-core/src/__fixtures__/${name}-cases.json`), 'utf8'));
const step = (ask: object) => {
  const answer = JSON.parse(cloudStepJson(JSON.stringify(ask)));
  expect(DOORS.cloudStepJson.result.parse(answer)).toEqual(answer);
  return answer;
};
const stateOf = (state: object) => JSON.stringify(state);

afterEach(() => setPlace('iPhone'));

describe('US-83 AC6: the cloud steps an app asks the engine for', () => {
  it('answers every row of the connection table', () => {
    const { states, events, cases } = table('cloud-connection');
    for (const row of cases) {
      const at = `${row.state} ${row.event}`;
      const { next } = row;
      const { state, ...answer } = step({ ask: 'connection', state: stateOf(states[row.state]), event: events[row.event] });
      expect(JSON.parse(state), at).toEqual(next);
      expect(answer, at).toEqual({ answer: 'connection', effects: row.effects, signInKey: row.signInKey, attempt: next.attempt,
        provider: next.provider ?? null, session: next.session ?? null, firstConnect: next.firstConnect ?? false });
      for (const [pending, { kind, ...rest }] of [[false, row.status], [true, row.statusPending]] as const) {
        expect(step({ ask: 'status', state, pending }), at).toEqual({ answer: 'status', status: kind, ...rest });
      }
    }
  });

  it('answers every row of the leaving table', () => {
    const { states, cases, presses, leaves } = table('cloud-leave');
    for (const row of cases) {
      const { state, ...answer } = step({ ask: 'leave', state: stateOf(states[row.state]), event: row.event });
      expect(JSON.parse(state)).toEqual(row.next);
      expect(answer).toEqual({ answer: 'leave', step: row.next.kind });
    }
    for (const { state, connected, purpose, press } of presses) {
      expect(step({ ask: 'press', state: stateOf(states[state]), connected, purpose }))
        .toEqual({ answer: 'press', press: press.kind, acknowledging: press.acknowledging ?? false });
    }
    for (const { held, acknowledging, close, forSwitch, outcome } of leaves) {
      const back = step({ ask: 'heldBack', held, acknowledging });
      const left = back.outcome === null ? step({ ask: 'afterClose', close, forSwitch }) : back;
      expect(left).toEqual({ answer: 'outcome', outcome: outcome.kind, copied: outcome.copied ?? false });
    }
  });

  it('starts on the phone, and with nothing asked', () => {
    expect(step({ ask: 'connection', event: { type: 'launched', provider: 'dropbox', firstConnect: true } }))
      .toMatchObject({ provider: 'dropbox', attempt: 0, session: null, firstConnect: true, effects: [] });
    expect(step({ ask: 'press', connected: 'dropbox', purpose: { kind: 'disconnect' } })).toMatchObject({ press: 'ask' });
  });

  it('refuses a state or an event it did not define', () => {
    for (const ask of [{ ask: 'connection', state: '{"kind":"open"}', event: { type: 'edited' } }, { ask: 'connection', event: { type: 'teleported' } }, { ask: 'other' }]) {
      expect(() => cloudStepJson(JSON.stringify(ask)), ask.ask).toThrow();
    }
  });

  it('says "this iPhone" until the app names another device', () => {
    const open = stateOf(table('cloud-connection').states.openClean);
    const another = () => step({ ask: 'connection', state: open, event: { type: 'signInReturned', key: 2, provider: 'dropbox', otherAccount: true } }).effects[0].message;
    expect([another(), new PhoneFileAdapter().label]).toEqual([
      'That is a different Dropbox account from the one this iPhone syncs with. To use it, disconnect first, then connect it.', 'This iPhone']);
    expect(placeName('phone')).toBe('');
    expect([another(), new PhoneFileAdapter().label]).toEqual([
      'That is a different Dropbox account from the one this phone syncs with. To use it, disconnect first, then connect it.', 'This phone']);
    expect(() => placeName('toaster' as 'phone')).toThrow();
  });
});
