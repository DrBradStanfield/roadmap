import * as z from '../../packages/health-core/src/zod';
import { flag, text } from './contract-wire';

const nullable = z.nullable(text);
const named = <S extends z.ZodMiniType>(schema: S, id: string) => schema.check(z.meta({ id })) as S;

/** What the app draws and says for the Inbox: health-core inboxView, less what `line` already says. */
export const INBOX_VIEW = named(z.object({
  settings: named(z.object({ label: text, checked: z.nullable(flag) }), 'InboxSettings'),
  message: nullable,
  consent: z.nullable(named(z.object({ title: text, paragraphs: z.array(text), accept: text, cancel: text }), 'InboxConsent')),
  line: z.nullable(named(z.object({ text, detail: z.optional(text), label: z.optional(nullable), command: z.optional(text) }), 'InboxLine')),
}), 'InboxView');

export const INBOX_ANSWER = named(z.object({
  view: z.nullable(INBOX_VIEW), busy: flag,
  review: z.optional(named(z.object({ state: text, decline: text }), 'InboxReview')),
}), 'InboxAnswer');
export type InboxAnswer = z.infer<typeof INBOX_ANSWER>;

export const INBOX_ASK = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal(['auto', 'open', 'enable', 'press', 'show', 'acknowledge', 'off']) }),
  z.strictObject({ kind: z.literal('reviewed'), state: text, answer: z.enum(['closed', 'declined']) }),
]);
