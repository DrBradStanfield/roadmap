import { expect, it } from 'vitest';
import { uploadUsageJson } from './upload-doors.test-helpers';
import { capture } from './optional-answers.test-helpers';

it('US-25 AC60: usage before a pick and after a read', () => {
  const usage = (state: object): unknown => JSON.parse(uploadUsageJson(JSON.stringify({ platform: 'phone', run: 1, ...state })));
  const open = usage({ phase: 'open', started: '2026-10-21T08:00:00.000Z', firstRead: '2026-10-21T08:00:04.000Z',
    files: [{ id: 'f', name: 'f.pdf', bytes: 1, hash: null, pages: null, status: { s: 'failed', reason: 'network', attempt: 1 } }] });
  expect(open).toEqual({ known: 0, failedFinal: 1, firstReadSeconds: 4 });
  capture('uploadUsageJson', { choosing: usage({ phase: 'choosing' }), open });
});
