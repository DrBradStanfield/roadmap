// US-15 AC98: the bubble's chat code loads on the first press, once, and opens once.
import { describe, expect, it } from 'vitest';
import { retryUrl, transition, type ChatLoad, type ChatLoadEvent, type ChatLoadEffect } from './chat-load';

const chat = { name: 'chat' };
const idle: ChatLoad<typeof chat> = { kind: 'idle' };
const loading: ChatLoad<typeof chat> = { kind: 'loading' };
const ready: ChatLoad<typeof chat> = { kind: 'ready', chat };
const press: ChatLoadEvent<typeof chat> = { type: 'press' };
const loaded: ChatLoadEvent<typeof chat> = { type: 'loaded', chat };
const failed: ChatLoadEvent<typeof chat> = { type: 'failed' };

const TABLE: Array<[string, ChatLoad<typeof chat>, ChatLoadEvent<typeof chat>, ChatLoad<typeof chat>, ChatLoadEffect]> = [
  ['the first press loads', idle, press, loading, 'load'],
  ['a press while loading waits: one load, no lost press', loading, press, loading, null],
  ['the load landing opens the chat the first press asked for', loading, loaded, ready, 'open'],
  ['a failed load leaves a bubble the next press tries again', loading, failed, idle, null],
  ['a press once loaded opens at once', ready, press, ready, 'open'],
  ['a stray landing while idle does nothing', idle, loaded, idle, null],
  ['a stray failure while idle does nothing', idle, failed, idle, null],
  ['a second landing once ready does nothing', ready, loaded, ready, null],
  ['a stray failure once ready does nothing', ready, failed, ready, null],
];

describe('US-15 AC98: the bubble\'s chat load as one state', () => {
  it.each(TABLE)('%s', (_name, from, event, to, effect) => {
    expect(transition(from, event)).toEqual({ state: to, effect });
  });

  it('a failed load, then a press, loads again', () => {
    const afterFail = transition(transition(idle, press).state, failed).state;
    expect(transition(afterFail, press)).toEqual({ state: loading, effect: 'load' });
  });
});

describe('US-15 AC98: a retried chunk load asks for a new URL beside the entry', () => {
  const CDN = 'https://cdn.shopify.com/extensions/abc/1.0/assets/';
  it.each([
    ['a plain CDN URL', `${CDN}health-site-chat.js`],
    ['a URL with a version query', `${CDN}health-site-chat.js?v=1`],
    ['a URL with a hash', `${CDN}health-site-chat.js#x`],
  ])('%s', (_name, entry) => {
    expect(retryUrl(entry, 'health-site-chat-chat-bundle.js', 2)).toBe(`${CDN}health-site-chat-chat-bundle.js?retry=2`);
  });
});
