import * as z from '../../packages/health-core/src/zod';
import type { CloudConnection, CloudEffect, CloudEvent, CloudStatus } from '../../packages/health-core/src/cloud-connection';
import type { LeaveAsk, LeaveEvent, LeaveOutcome } from '../../packages/health-core/src/cloud-leave';
import { flag, nullableText, provider, text } from './contract-wire';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const int = z.int();
const problem = z.catchall(z.object({ kind: text }), z.union([text, z.number()]));
const view = z.record(text, z.union([text, z.number()]));
const maybeProvider = z.nullable(provider);

const connected = { provider, attempt: int, connectedAt: int };
export const CONNECTION = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('phone'), attempt: int, copiedFrom: maybeProvider }),
  z.strictObject({ kind: z.literal('closed'), ...connected, firstConnect: flag, problem: z.nullable(problem) }),
  z.strictObject({ kind: z.literal('opening'), ...connected, firstConnect: flag, tries: int, editsSince: int,
    held: z.strictObject({ news: z.record(text, view), failures: z.record(text, problem) }) }),
  z.strictObject({ kind: z.literal('open'), ...connected, session: int, save: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('clean'), at: z.number() }), z.strictObject({ kind: z.literal('saving') }), z.strictObject({ kind: z.literal('failed'), problem }),
  ]) }),
  z.strictObject({ kind: z.literal('closing'), provider, attempt: int, firstConnect: flag }),
]);
true satisfies Same<z.infer<typeof CONNECTION>, CloudConnection>;

const outcome = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('done') }), z.strictObject({ kind: z.literal('waiting') }), z.strictObject({ kind: z.literal('failed'), problem }),
]);
const news = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['saving', 'saved', 'synced', 'syncedRead', 'other']) }),
  z.strictObject({ kind: z.literal('failed'), problem }), z.strictObject({ kind: z.literal('changed'), view }),
]);
const connectionEvent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('launched'), provider: maybeProvider, firstConnect: flag }),
  z.strictObject({ type: z.literal('signInStarted'), provider }),
  z.strictObject({ type: z.literal('signInReturned'), key: int, provider, otherAccount: flag }),
  z.strictObject({ type: z.literal('keepFailed'), attempt: int, problem, onFile: flag }),
  z.strictObject({ type: z.enum(['openStarted', 'edited', 'syncStarted', 'disconnectStarted']) }),
  z.strictObject({ type: z.literal('opened'), attempt: int, session: int, at: z.number() }),
  z.strictObject({ type: z.literal('openFailed'), attempt: int, problem }),
  z.strictObject({ type: z.literal('news'), session: int, news, at: z.number() }),
  z.strictObject({ type: z.enum(['syncEnded', 'eraseEnded']), session: int, outcome, at: z.number() }),
  z.strictObject({ type: z.literal('disconnectEnded'), attempt: int, close: nullableText }),
  z.strictObject({ type: z.literal('closeFailed'), attempt: int }),
]);
true satisfies Same<z.infer<typeof connectionEvent>['type'], CloudEvent['type']>;

const purpose = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('disconnect') }), z.strictObject({ kind: z.literal('switchTo'), provider })]);
export const LEAVE = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('idle') }),
  z.strictObject({ kind: z.enum(['checking', 'confirm', 'notErased', 'closing']), provider, purpose }),
]);
true satisfies Same<z.infer<typeof LEAVE>, LeaveAsk>;
const LEFT = ['done', 'refused', 'failed', 'unreachable', 'eraseUnsent', 'eraseRefused'] as const;
true satisfies Same<(typeof LEFT)[number], LeaveOutcome['kind']>;
const left = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('done'), copied: flag }), z.strictObject({ kind: z.enum(['refused', 'failed', 'unreachable', 'eraseUnsent', 'eraseRefused']) }),
]);
const leaveEvent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('tapped'), provider, purpose }),
  z.strictObject({ type: z.literal('answered'), held: nullableText, connected: maybeProvider }),
  z.strictObject({ type: z.enum(['confirmed', 'cancelled']) }),
  z.strictObject({ type: z.literal('ended'), outcome: left, from: provider, purpose }),
  z.strictObject({ type: z.literal('providerChanged'), connected: maybeProvider }),
]);
true satisfies Same<z.infer<typeof leaveEvent>, LeaveEvent>;

/** `state` is the text of the last answer, and left out for the first step. */
export const CLOUD_STEP_ASK = z.discriminatedUnion('ask', [
  z.strictObject({ ask: z.literal('connection'), state: z.optional(text), event: connectionEvent }),
  z.strictObject({ ask: z.literal('status'), state: text, pending: flag }),
  z.strictObject({ ask: z.literal('leave'), state: z.optional(text), event: leaveEvent }),
  z.strictObject({ ask: z.literal('press'), state: z.optional(text), connected: maybeProvider, purpose }),
  z.strictObject({ ask: z.literal('heldBack'), held: nullableText, acknowledging: flag }),
  z.strictObject({ ask: z.literal('afterClose'), close: nullableText, forSwitch: flag }),
]);

const effect = z.discriminatedUnion('type', [
  z.object({ type: z.literal('refuse'), message: text }),
  z.object({ type: z.literal('cancel') }),
  z.object({ type: z.literal('keep') }),
  z.object({ type: z.literal('unkeep') }),
  z.object({ type: z.literal('showPhone') }),
  z.object({ type: z.literal('showCloud'), view: z.unknown() }),
  z.object({ type: z.literal('remember'), provider }),
  z.object({ type: z.literal('open'), attempt: int, firstConnect: flag, mergePhone: flag }),
  z.object({ type: z.literal('closeSession'), attempt: int }),
]).check(z.meta({ id: 'CloudStepEffect' }));
true satisfies Same<z.infer<typeof effect>['type'], CloudEffect['type']>;

const STATUS = ['onPhone', 'connecting', 'saving', 'disconnecting', 'synced', 'problem'] as const;
true satisfies Same<(typeof STATUS)[number], CloudStatus['kind']>;

/** `state` goes back unread. `session` is the open one. An `outcome` of null means go on. */
export const CLOUD_STEP = z.discriminatedUnion('answer', [
  z.object({ answer: z.literal('connection'), state: text, provider: maybeProvider, attempt: int, session: z.nullable(int), firstConnect: flag, signInKey: int, effects: z.array(effect) }),
  z.object({ answer: z.literal('status'), status: z.enum(STATUS), at: z.optional(z.number()), problem: z.optional(z.unknown()) }),
  z.object({ answer: z.literal('leave'), state: text, step: z.enum(['idle', 'checking', 'confirm', 'notErased', 'closing']) }),
  z.object({ answer: z.literal('press'), press: z.enum(['ask', 'run', 'nothing']), acknowledging: flag }),
  z.object({ answer: z.literal('outcome'), outcome: z.nullable(z.enum(LEFT)), copied: flag }),
]).check(z.meta({ id: 'CloudStep' }));
