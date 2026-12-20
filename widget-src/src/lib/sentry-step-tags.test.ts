import { describe, it, expect } from 'vitest';
import type * as Sentry from '@sentry/react';
import { scrubEvent } from './sentry';
import { BRANCH_TAGS, OP_TAGS } from './error-diagnostics';

// US-09 AC6e: the strict Sentry envelope keeps the step words its callers send (`op`, and the upload save's
// `branch`), read from the same exported lists the callers type their tags with. Synthetic values only.
const event = (tags: Record<string, string>) => ({ type: undefined, tags } as Sentry.ErrorEvent);

describe('scrubEvent: step tags the strict captures send are kept (US-09 AC6e)', () => {
  // web-record-host.ts report(): record upkeep after a save or an erase.
  it.each(['clear-off-file', 'after-save'])('cloud-sync op %s is kept', (op) => {
    expect(scrubEvent(event({ area: 'cloud-sync', op }))?.tags).toEqual({ area: 'cloud-sync', op });
  });
  // connect.ts: the device fence write at log-off and the copy to this device.
  it.each(['log-off-device', 'copy-to-device'])('cloud-sync op %s is kept', (op) => {
    expect(scrubEvent(event({ area: 'cloud-sync', op }))?.tags).toEqual({ area: 'cloud-sync', op });
  });
  // upload-save-store.ts (original) and upload-shared-save.ts (reread, commit).
  it.each(['original', 'reread', 'commit'])('upload-save branch %s is kept', (branch) => {
    expect(scrubEvent(event({ area: 'upload-save', branch }))?.tags).toEqual({ area: 'upload-save', branch });
  });

  it('every word on both lists is kept, and the lists hold no duplicate', () => {
    for (const op of OP_TAGS) expect(scrubEvent(event({ area: 'cloud-sync', op }))?.tags).toEqual({ area: 'cloud-sync', op });
    for (const branch of BRANCH_TAGS) expect(scrubEvent(event({ area: 'upload-save', branch }))?.tags).toEqual({ area: 'upload-save', branch });
    expect(new Set(OP_TAGS).size).toBe(OP_TAGS.length);
    expect(new Set(BRANCH_TAGS).size).toBe(BRANCH_TAGS.length);
  });
});

describe('scrubEvent: only a fixed word rides in a step tag (US-09 AC6e)', () => {
  it('each listed word is letters and hyphens only, so no number or free text is on either list', () => {
    for (const word of [...OP_TAGS, ...BRANCH_TAGS]) expect(word).toMatch(/^[a-zA-Z]+(-[a-zA-Z]+)*$/);
  });

  // A value beside, inside or in place of a listed word, a case change and a padded word: each is dropped.
  const offList = ['LDL 3.4 mmol/L', 'reread 5.1', 'commit:ldl=3.4', 'Reread', 'After-Save', ' commit', 'after-save ', 'original-2', '7.2'];
  it.each(offList)('op %j is dropped and nothing else is kept', (value) => {
    const scrubbed = scrubEvent(event({ area: 'cloud-sync', op: value, branch: value }));
    expect(scrubbed?.tags).toEqual({ area: 'cloud-sync' });
  });
  it.each(offList)('upload-save branch %j is dropped and nothing else is kept', (value) => {
    const scrubbed = scrubEvent(event({ area: 'upload-save', branch: value, op: value }));
    expect(scrubbed?.tags).toEqual({ area: 'upload-save' });
    expect(JSON.stringify(scrubbed)).not.toMatch(/\d/);
  });
});
