// US-15 AC98: the storefront chat's code loads once per page, on the bubble's intent or press or
// for the panel; a press opens once, only if the focus stayed; failures retry under a new attempt.
import { describe, expect, it } from 'vitest';
import { transition, type ChatLoad, type ChatLoadEvent, type ChatLoadEffect } from './chat-load';
import { retryUrl } from './retrying-import';

type S = ChatLoad<string, string>;
type E = ChatLoadEvent<string, string>;
const idle: S = { kind: 'idle' };
const warming = (failures = 0, panel = false): S => ({ kind: 'loading', failures, want: { panel, press: null } });
const pressed = (failures = 0, panel = false): S => ({ kind: 'loading', failures, want: { panel, press: { focus: 'bubble' } } });
const failed = (failures: number, panel = false): S => ({ kind: 'failed', failures, panel });
const ready: S = { kind: 'ready', code: 'code' };
const intent: E = { type: 'intent' };
const press: E = { type: 'press', focus: 'bubble' };
const pressElsewhere: E = { type: 'press', focus: 'field' };
const panel: E = { type: 'panel' };
const cancel: E = { type: 'cancel' };
const landed: E = { type: 'loaded', code: 'code', focus: 'bubble' };
const landedFocusMoved: E = { type: 'loaded', code: 'code', focus: 'field' };
const fail: E = { type: 'failed' };
const load = (attempt: number): ChatLoadEffect => ({ type: 'load', attempt });
const OPEN: ChatLoadEffect = { type: 'open' };
const MOUNT: ChatLoadEffect = { type: 'mount-panel' };
const report = (failures: number, by: 'bubble' | 'panel'): ChatLoadEffect => ({ type: 'report', failures, by });

const TABLE: Array<[string, S, E, S, ChatLoadEffect[]]> = [
  ['a pointer or focus on the bubble starts the first load', idle, intent, warming(), [load(0)]],
  ['a first press starts the first load and waits busy', idle, press, pressed(), [load(0)]],
  ['the panel starts the first load', idle, panel, warming(0, true), [load(0)]],
  ['more intent while loading loads nothing more', warming(), intent, warming(), []],
  ['a press while warming waits for that load: nothing loaded twice', warming(), press, pressed(), []],
  ['presses while loading wait for the same load; the latest press\'s focus is kept', pressed(), pressElsewhere, { kind: 'loading', failures: 0, want: { panel: false, press: { focus: 'field' } } }, []],
  ['the latest press\'s focus is the one compared: landing there opens', { kind: 'loading', failures: 0, want: { panel: false, press: { focus: 'field' } } }, landedFocusMoved, ready, [OPEN]],
  ['Escape on the bubble cancels the waiting press; the load goes on', pressed(), cancel, warming(), []],
  ['the load landing opens the chat the press asked for', pressed(), landed, ready, [OPEN]],
  ['the load landing after the focus moved opens nothing: the bubble stays, ready', pressed(), landedFocusMoved, ready, []],
  ['the load landing after Escape opens nothing', warming(), landed, ready, []],
  ['the load landing draws a waiting panel', warming(0, true), landed, ready, [MOUNT]],
  ['the load landing draws the panel and opens the chat', pressed(0, true), landed, ready, [MOUNT, OPEN]],
  ['a failed load counts the failure, clears the press and keeps the panel waiting', pressed(0, true), fail, failed(1, true), []],
  ['after a failure, hovering does not retry', failed(1), intent, failed(1), []],
  ['after a failure, a press loads again as attempt 1', failed(1), press, pressed(1), [load(1)]],
  ['a second failure counts two', pressed(1), fail, failed(2), []],
  ['after two failures, a press loads as attempt 2', failed(2), press, pressed(2), [load(2)]],
  ['a retry that lands opens and reports the failures once, from the bubble', pressed(2), landed, ready, [OPEN, report(2, 'bubble')]],
  ['a retry pressed on the bubble also draws the panel that waited, reported from the bubble', pressed(1, true), landed, ready, [MOUNT, OPEN, report(1, 'bubble')]],
  ['a landing with no press after failures reports from the panel', warming(1, true), landed, ready, [MOUNT, report(1, 'panel')]],
  ['once loaded, a press opens at once', ready, press, ready, [OPEN]],
  ['once loaded, intent, panel and cancel do nothing', ready, intent, ready, []],
  ['a stray failure once ready does nothing (the code is loaded)', ready, fail, ready, []],
  ['a stray landing while idle does nothing', idle, landed, idle, []],
  ['a stray cancel while idle does nothing', idle, cancel, idle, []],
];

describe('US-15 AC98: the chat load as one state', () => {
  it.each(TABLE)('%s', (_name, from, event, to, effects) => {
    expect(transition(from, event)).toEqual({ state: to, effects });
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
