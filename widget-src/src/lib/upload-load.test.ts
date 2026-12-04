// US-12 AC34: the upload window's code loads once per page, on an upload control's intent or press; a press
// opens once, only if the focus stayed; a failure a press waited for is reported once and retried on the next press.
import { describe, expect, it } from 'vitest';
import { transition, type UploadLoad, type UploadLoadEvent, type UploadLoadEffect } from './upload-load';

type S = UploadLoad<string, string>;
type E = UploadLoadEvent<string, string>;
const idle: S = { kind: 'idle' };
const warming = (failures = 0): S => ({ kind: 'loading', failures, press: null });
const pressed = (failures = 0, opener = 'button'): S => ({ kind: 'loading', failures, press: { opener, focus: opener } });
const failed = (failures: number, notice: boolean): S => ({ kind: 'failed', failures, notice: notice ? { opener: 'button' } : null });
const ready: S = { kind: 'ready', code: 'code' };
const intent: E = { type: 'intent' };
const press = (opener = 'button'): E => ({ type: 'press', opener, focus: opener });
const cancel: E = { type: 'cancel' };
const landed = (focus = 'button'): E => ({ type: 'loaded', code: 'code', focus });
const fail: E = { type: 'failed', error: 'synthetic' };
const dismiss: E = { type: 'dismiss' };
const load = (attempt: number): UploadLoadEffect<string> => ({ type: 'load', attempt });
const open = (opener = 'button'): UploadLoadEffect<string> => ({ type: 'open', opener });
const REPORT: UploadLoadEffect<string> = { type: 'report', error: 'synthetic' };

const TABLE: Array<[string, S, E, S, UploadLoadEffect<string>[]]> = [
  ['a pointer or focus on an upload control starts the first load', idle, intent, warming(), [load(0)]],
  ['a first press starts the first load and waits busy', idle, press(), pressed(), [load(0)]],
  ['more intent while loading loads nothing more', warming(), intent, warming(), []],
  ['a press while warming waits for that load: nothing loaded twice', warming(), press(), pressed(), []],
  ['a second press while loading replaces the first: the latest control waits', pressed(), press('other'), pressed(0, 'other'), []],
  ['Escape cancels the waiting press; the load goes on', pressed(), cancel, warming(), []],
  ['Escape with no press waiting changes nothing', warming(), cancel, warming(), []],
  ['the load landing opens the window from the control pressed', pressed(), landed(), ready, [open()]],
  ['the load landing after the focus moved opens nothing', pressed(), landed('field'), ready, []],
  ['the load landing after Escape opens nothing', warming(), landed(), ready, []],
  ['a failed load a press waited for is reported once and shows the failure', pressed(), fail, failed(1, true), [REPORT]],
  ['a failed load nobody pressed for is counted, not reported', warming(), fail, failed(1, false), []],
  ['closing the failure notice keeps the count', failed(1, true), dismiss, failed(1, false), []],
  ['after a failure, hovering does not retry', failed(1, false), intent, failed(1, false), []],
  ['after a failure, a press loads again as attempt 1', failed(1, true), press(), pressed(1), [load(1)]],
  ['a second failure counts two', pressed(1), fail, failed(2, true), [REPORT]],
  ['after two failures, a press loads as attempt 2', failed(2, false), press(), pressed(2), [load(2)]],
  ['a retry that lands opens', pressed(2), landed(), ready, [open()]],
  ['once loaded, a press opens at once', ready, press(), ready, [open()]],
  ['once loaded, intent and cancel do nothing', ready, intent, ready, []],
  ['a stray failure once ready does nothing (the code is loaded)', ready, fail, ready, []],
  ['a stray landing while idle does nothing', idle, landed(), idle, []],
  ['a stray dismiss with no notice does nothing', failed(1, false), dismiss, failed(1, false), []],
];

describe('US-12 AC34: the upload code load as one state', () => {
  it.each(TABLE)('%s', (_name, from, event, to, effects) => {
    expect(transition(from, event)).toEqual({ state: to, effects });
  });
});
