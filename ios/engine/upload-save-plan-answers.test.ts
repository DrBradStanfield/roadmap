import { expect, it } from 'vitest';
import { NO_CHOICES } from '../../packages/health-core/src/upload-choices';
import { uploadSavePlanJson } from './upload-doors.test-helpers';
import { capture } from './optional-answers.test-helpers';

it('US-25 AC60: the plan carries the letter text by file', () => {
  const now = '2026-10-21T08:00:00.000Z';
  const contentMarkdown = '# Letter\n## Notes\nText\n- Item\n1. Step\n| Column |\n| --- |\n| Cell |';
  const extraction = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [],
    document: { classification: 'clinic_letter', title: 'Letter', documentDate: null, contentMarkdown, metadata: {} } };
  const letter = { id: 'letter', name: 'letter.pdf', bytes: 1, hash: 'h-letter', pages: { count: 1, truncated: false },
    status: { s: 'read', extraction, choices: NO_CHOICES } };
  const plan = (files: unknown[]): unknown => JSON.parse(uploadSavePlanJson(JSON.stringify({
    phase: 'open', platform: 'phone', run: 1, started: now, firstRead: now, files,
  }), '', now, false, 'phone'));
  const open = plan([letter]);
  expect(open).toMatchObject({ documents: [{ fileId: 'letter', fields: { contentMd: contentMarkdown } }] });
  capture('uploadSavePlanJson', { open, empty: plan([]) });
});
