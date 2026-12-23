import { expect, it } from 'vitest';
import { initialUpload, transition } from './upload-flow';
import { NO_CHOICES } from './upload-choices';
import { result, now, bytes } from './cloud-inbox.test-helpers';
import { createEmptyFile } from './roadmap-file';
import { uploadListPage } from './upload-list-page';
import { uploadReview } from './upload-review';

it.each(['choosing','consent','open'])('US-82 AC7 opens read files from %s only when free', phase => {
  const start = initialUpload('web');
  const state = phase === 'choosing' ? start : transition(start, { type: 'picked', needsConsent: phase === 'consent',
    now, files: [{ id: 'a', name: 'a.pdf', bytes: 1, kind: 'file' }] }).state;
  const files = [{ id: 'b', name: 'b.pdf', bytes: 1, hash: bytes(1).sha256, pages: null,
    status: { s: 'read' as const, extraction: result.extraction, choices: NO_CHOICES } }];
  const inbox = { account: 'one', erase: '[0,null]' };
  expect(transition(state, { type: 'alreadyRead', files, now, ...inbox })).toEqual({
    state: phase === 'choosing' ? { ...start, phase: 'open', run: 1, inbox, files, started: now, firstRead: now } : state,
    effects: [],
  });
});

it('US-82 AC1 drops the held review when consent ends during save', () => {
  const files = [{ id: 'b', name: 'b.pdf', bytes: 1, hash: bytes(1).sha256, pages: null,
    status: { s: 'read' as const, extraction: result.extraction, choices: NO_CHOICES } }];
  const open = transition(initialUpload('web'), { type: 'alreadyRead', account: 'one', erase: '[0,null]', files, now }).state;
  const saving = transition(open, { type: 'saveStarted' }).state;
  expect(saving.phase).toBe('saving');
  const ended = transition(saving, { type: 'discard' });
  expect(ended.state.phase).toBe('choosing');
  expect(ended.effects).toContainEqual({ type: 'forget', run: 1, ids: ['b'] });
});

it.each([[true, "Don't add these"], [false, 'Close']])('US-82 AC12 with nothing to save, an Inbox review %s says %s', (inbox, words) => {
  const files = [{ id: 'b', name: 'b.pdf', bytes: 1, hash: bytes(1).sha256, pages: null,
    status: { s: 'read' as const, extraction: { ...result.extraction, values: [], additionalValues: [], document: null, classification: 'other' as const }, choices: NO_CHOICES } }];
  const opened = transition(initialUpload('web'), { type: 'alreadyRead', account: 'one', erase: '[0,null]', files, now }).state;
  const state = inbox ? opened : { ...opened, inbox: undefined };
  const record = createEmptyFile({ deviceId: 'test', now });
  expect(uploadListPage(state, record, now, uploadReview(state, record, now), true).close).toBe(words);
});
