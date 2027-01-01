// The phone's cloud connection and leaving it, stepped for an app that keeps no copy of the rules (US-83 AC6).
import * as connection from '../../packages/health-core/src/cloud-connection';
import * as leave from '../../packages/health-core/src/cloud-leave';
import type * as z from '../../packages/health-core/src/zod';
import { checkArgs } from './contract';
import { CLOUD_STEP, CLOUD_STEP_ASK, CONNECTION, LEAVE } from './contract-cloud-step';
import { setPlace, thisPhone, type PLACE_NAMES } from './place';

type Answer = z.infer<typeof CLOUD_STEP>;

const connectionOf = (state?: string): connection.CloudConnection =>
  (state === undefined ? { kind: 'phone', attempt: 0, copiedFrom: null } : CONNECTION.parse(JSON.parse(state)));
const leaveOf = (state?: string): leave.LeaveAsk => (state === undefined ? { kind: 'idle' } : LEAVE.parse(JSON.parse(state)));
const outcomeOf = (outcome: leave.LeaveOutcome | null): Answer =>
  ({ answer: 'outcome', outcome: outcome?.kind ?? null, copied: outcome?.kind === 'done' && outcome.copied });

function answerTo(ask: z.infer<typeof CLOUD_STEP_ASK>): Answer {
  switch (ask.ask) {
    case 'connection': {
      const { next, effects } = connection.transition(connectionOf(ask.state), ask.event as connection.CloudEvent, thisPhone());
      return {
        answer: 'connection', state: JSON.stringify(next), effects,
        provider: next.kind === 'phone' ? null : next.provider, attempt: next.attempt, session: next.kind === 'open' ? next.session : null,
        firstConnect: 'firstConnect' in next && next.firstConnect, signInKey: connection.signInKey(next),
      };
    }
    case 'status': {
      const { kind, ...rest } = connection.statusOf(connectionOf(ask.state), ask.pending);
      return { answer: 'status', status: kind, ...rest };
    }
    case 'leave': {
      const next = leave.transition(leaveOf(ask.state), ask.event);
      return { answer: 'leave', state: JSON.stringify(next), step: next.kind };
    }
    case 'press': {
      const press = leave.press(leaveOf(ask.state), ask.connected, ask.purpose);
      return { answer: 'press', press: press.kind, acknowledging: press.kind === 'run' && press.acknowledging };
    }
    case 'heldBack': return outcomeOf(leave.heldBack(ask.held, ask.acknowledging));
    case 'afterClose': return outcomeOf(leave.afterClose(ask.close, ask.forSwitch));
  }
}

export function cloudStepJson(ask: string): string {
  checkArgs('cloudStepJson', arguments);
  return JSON.stringify(answerTo(CLOUD_STEP_ASK.parse(JSON.parse(ask))));
}

export function placeName(name: (typeof PLACE_NAMES)[number]): string {
  checkArgs('placeName', arguments);
  setPlace(name);
  return '';
}
