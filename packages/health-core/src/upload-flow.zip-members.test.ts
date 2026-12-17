/**
 * US-12 AC39: a ZIP with more files than one upload reads. Both clients hand the shared state every member they
 * keep; it reads the first 200, names each of the next 50 with the over-the-limit line, and counts the rest on one line.
 * One table for both platforms, at the boundary; the iPhone's side (no member past 200 read) is ZipLazyReadTests.swift.
 */
import { describe, expect, it } from 'vitest';
import { EMPTY, NOW } from './import-review.test-helpers';
import { filesCounted, initialUpload, transition, type UploadEvent, type UploadState } from './upload-flow';
import { uploadReview } from './upload-review';
import { OVER_LIMIT_TEXT } from './upload-text';
import { uploadView } from './upload-view';
import type { UploadPlatform } from './upload-rules';

const pickZip = (direct = 0): UploadEvent => ({
  type: 'picked', needsConsent: false, now: NOW,
  files: [...Array.from({ length: direct }, (_, i) => ({ id: `d${i}`, name: `d${i}.pdf`, bytes: 1, kind: 'file' as const })),
    { id: 'z', name: 'labs.zip', bytes: 1, kind: 'zip' as const }],
});
const members = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `z/${i}`, name: `r${i}.pdf`, bytes: 1 }));
const listedZip = (platform: UploadPlatform, n: number, direct = 0) => {
  const picked = transition(initialUpload(platform), pickZip(direct)).state;
  return transition(picked, { type: 'listed', run: 1, zip: 'z', members: members(n) });
};
const rowsOf = (s: UploadState) => uploadView(s, EMPTY, NOW, uploadReview(s, EMPTY, NOW), true).files.rows;
const forgotten = (effects: ReturnType<typeof transition>['effects']) => effects.flatMap((e) => (e.type === 'forget' ? e.ids : []));

// members: in the ZIP. read: kept to read. named: refused by name, the over-the-limit line. more: the one line's count.
const TABLE = [
  { members: 199, read: 199, named: 0, more: null },
  { members: 200, read: 200, named: 0, more: null },
  { members: 201, read: 200, named: 1, more: null },
  { members: 250, read: 200, named: 50, more: null },
  { members: 251, read: 200, named: 50, more: { name: '1 more file', line: 'Not read. One upload takes at most 200 files. Upload it separately.' } },
  { members: 5000, read: 200, named: 50, more: { name: '4750 more files', line: 'Not read. One upload takes at most 200 files. Upload them separately.' } },
];

describe('US-12 AC39: a ZIP past the 200-file limit, through the shared listing', () => {
  for (const platform of ['web', 'phone'] as const) {
    it.each(TABLE)(`${platform}: $members members read $read, name $named past the limit, and count the rest on one line`, ({ members: n, read, named, more }) => {
      const { state, effects } = listedZip(platform, n);
      expect(state.phase).toBe('open');
      const files = state.phase === 'open' ? state.files : [];
      expect(files.filter((f) => f.status.s !== 'refused')).toHaveLength(read);
      expect(filesCounted(files)).toBe(n); // upload_outcome's picked counts every member (US-12 AC10)
      const rows = rowsOf(state);
      expect(rows).toHaveLength(read + named + (more ? 1 : 0));
      expect(rows.slice(read, read + named).every((r, i) => r.name === `labs.zip/r${read + i}.pdf` && r.status === OVER_LIMIT_TEXT)).toBe(true);
      expect(rows.slice(read + named)).toEqual(more ? [expect.objectContaining({ name: more.name, status: more.line, notFullyRead: true })] : []);
      // Every member past the first 200 is let go at once and never hashed, so never read.
      const past = members(n).slice(200).map((m) => m.id);
      expect(forgotten(effects)).toEqual(expect.arrayContaining(past));
      expect(effects.some((e) => e.type === 'hash' && past.includes(e.id))).toBe(false);
    });
  }

  it('counts the whole pick: 150 files picked beside a ZIP of 300 read 50 of its members, name 200, and count 50', () => {
    const { state } = listedZip('web', 300, 150);
    const files = state.phase === 'open' ? state.files : [];
    expect(files.filter((f) => f.status.s !== 'refused')).toHaveLength(200);
    expect(files.filter((f) => f.status.s === 'refused' && f.status.verdict === 'tooMany' && f.status.more === undefined)).toHaveLength(200);
    expect(rowsOf(state).at(-1)).toMatchObject({ name: '50 more files', status: 'Not read. One upload takes at most 200 files. Upload them separately.' });
  });
});
