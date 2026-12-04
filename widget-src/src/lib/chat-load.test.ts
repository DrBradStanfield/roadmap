// US-15 AC98: the bubble's chat code loads on intent or the first press, once, and opens once.
import { describe, expect, it } from 'vitest';
import { retryUrl, transition, type ChatLoad, type ChatLoadEvent, type ChatLoadEffect } from './chat-load';

type S = ChatLoad<string, string>;
type E = ChatLoadEvent<string, string>;
const idle: S = { kind: 'idle' };
const warming: S = { kind: 'warming' };
const loading: S = { kind: 'loading', focus: 'bubble' };
const failed: S = { kind: 'failed' };
const ready: S = { kind: 'ready', chat: 'chat' };
const intent: E = { type: 'intent' };
const press: E = { type: 'press', focus: 'bubble' };
const pressElsewhere: E = { type: 'press', focus: 'field' };
const loadedSameFocus: E = { type: 'loaded', chat: 'chat', focus: 'bubble' };
const loadedFocusMoved: E = { type: 'loaded', chat: 'chat', focus: 'field' };
const fail: E = { type: 'failed' };
const LOAD: ChatLoadEffect = { type: 'load' };
const OPEN: ChatLoadEffect = { type: 'open', takeFocus: true };
const OPEN_NO_FOCUS: ChatLoadEffect = { type: 'open', takeFocus: false };

const TABLE: Array<[string, S, E, S, ChatLoadEffect]> = [
  ['a pointer or focus on the bubble starts the load', idle, intent, warming, LOAD],
  ['a first press starts the load and shows busy', idle, press, loading, LOAD],
  ['more intent while warming loads nothing more', warming, intent, warming, null],
  ['a press while warming waits for that load: busy, nothing loaded twice', warming, press, loading, null],
  ['a warm load landing with no press opens nothing', warming, loadedSameFocus, ready, null],
  ['a warm load failing waits for a press', warming, fail, failed, null],
  ['presses while loading wait: one load, no lost press, the first press\'s focus kept', loading, pressElsewhere, loading, null],
  ['intent while loading does nothing', loading, intent, loading, null],
  ['the load landing opens the chat the press asked for, taking the focus', loading, loadedSameFocus, ready, OPEN],
  ['the load landing after the focus moved on opens without taking it', loading, loadedFocusMoved, ready, OPEN_NO_FOCUS],
  ['a failed load clears busy and leaves the bubble usable', loading, fail, failed, null],
  ['after a failure, hovering does not retry', failed, intent, failed, null],
  ['after a failure, a press loads again', failed, press, loading, LOAD],
  ['once loaded, a press opens at once', ready, press, ready, OPEN],
  ['once loaded, intent does nothing', ready, intent, ready, null],
  ['a stray landing while idle does nothing', idle, loadedSameFocus, idle, null],
  ['a stray failure once ready does nothing', ready, fail, ready, null],
];

describe('US-15 AC98: the bubble\'s chat load as one state', () => {
  it.each(TABLE)('%s', (_name, from, event, to, effect) => {
    expect(transition(from, event)).toEqual({ state: to, effect });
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
