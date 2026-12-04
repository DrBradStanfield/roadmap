// US-12 AC34: the upload window's code loads once per page, on an upload control's intent or press. A press opens
// the window's frame at once; the window takes its place when the code lands. A failed load a press asked for is
// reported once, shown in the frame if it is still open; a hover's prefetch fails silently; the next press retries.
// Closing the frame leaves the load running; leaving the page forgets the press.
import { describe, expect, it } from 'vitest';
import { transition, type UploadLoad, type UploadLoadEvent, type UploadLoadEffect } from './upload-load';

type S = UploadLoad<string, string>;
type E = UploadLoadEvent<string, string>;
const shell = (opener = 'button') => ({ opener });
const idle: S = { kind: 'idle' };
const warming = (failures = 0): S => ({ kind: 'loading', failures, shell: null, pressed: false });
const shown = (failures = 0, opener = 'button'): S => ({ kind: 'loading', failures, shell: shell(opener), pressed: true });
const closedAfterPress = (failures = 0): S => ({ kind: 'loading', failures, shell: null, pressed: true });
const failed = (failures: number, open: boolean): S => ({ kind: 'failed', failures, shell: open ? shell() : null });
const ready: S = { kind: 'ready', code: 'code' };
const intent: E = { type: 'intent' };
const press = (opener = 'button'): E => ({ type: 'press', opener });
const close: E = { type: 'close' };
const leave: E = { type: 'leave' };
const landed: E = { type: 'loaded', code: 'code' };
const fail: E = { type: 'failed', error: 'synthetic' };
const load = (attempt: number): UploadLoadEffect<string> => ({ type: 'load', attempt });
const open = (opener = 'button'): UploadLoadEffect<string> => ({ type: 'open', opener });
const REPORT: UploadLoadEffect<string> = { type: 'report', error: 'synthetic' };

const TABLE: Array<[string, S, E, S, UploadLoadEffect<string>[]]> = [
  ['a pointer or focus on an upload control starts the first load', idle, intent, warming(), [load(0)]],
  ['a first press starts the first load and opens the frame at once', idle, press(), shown(), [load(0)]],
  ['more intent while loading loads nothing more', warming(), intent, warming(), []],
  ['a press while warming opens the frame for that load: nothing loaded twice', warming(), press(), shown(), []],
  ['a later press while loading moves the frame to the latest control', shown(), press('other'), shown(0, 'other'), []],
  ['closing the frame leaves the load running and remembers the press', shown(), close, closedAfterPress(), []],
  ['a press after closing, while still loading, opens the frame again', closedAfterPress(), press(), shown(), []],
  ['closing with no frame open changes nothing', warming(), close, warming(), []],
  ['the load landing replaces the frame with the window, from the control pressed', shown(), landed, ready, [open()]],
  ['the load landing after the frame was closed opens nothing', closedAfterPress(), landed, ready, []],
  ['a failed load the open frame waited for is reported once and shown there', shown(), fail, failed(1, true), [REPORT]],
  ['a failed load a press asked for, after its frame was closed, is reported once and shows nothing', closedAfterPress(), fail, failed(1, false), [REPORT]],
  ['a failed hover prefetch is counted, not reported', warming(), fail, failed(1, false), []],
  ['leaving the page closes the frame and forgets the press', shown(), leave, warming(), []],
  ['a failure after the page was left is counted, not reported', warming(), fail, failed(1, false), []],
  ['leaving with the failure showing closes it', failed(1, true), leave, failed(1, false), []],
  ['closing the failed frame keeps the count', failed(1, true), close, failed(1, false), []],
  ['after a failure, hovering does not retry', failed(1, false), intent, failed(1, false), []],
  ['after a failure, a press opens the frame and loads again as attempt 1', failed(1, true), press(), shown(1), [load(1)]],
  ['a second failure counts two', shown(1), fail, failed(2, true), [REPORT]],
  ['after two failures, a press loads as attempt 2', failed(2, false), press(), shown(2), [load(2)]],
  ['a retry that lands opens the window', shown(2), landed, ready, [open()]],
  ['once loaded, a press opens the window at once', ready, press(), ready, [open()]],
  ['once loaded, intent, close and leave do nothing', ready, leave, ready, []],
  ['a stray failure once ready does nothing (the code is loaded)', ready, fail, ready, []],
  ['a stray landing while idle does nothing', idle, landed, idle, []],
  ['a stray close with no frame does nothing', failed(1, false), close, failed(1, false), []],
];

describe('US-12 AC34: the upload code load as one state', () => {
  it.each(TABLE)('%s', (_name, from, event, to, effects) => {
    expect(transition(from, event)).toEqual({ state: to, effects });
  });
});
