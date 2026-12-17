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
import { UPLOAD_STATE } from './upload-schema';
import { uploadView } from './upload-view';
import type { UploadPlatform } from './upload-rules';

const pickZip = (direct = 0): UploadEvent => ({
  type: 'picked', needsConsent: false, now: NOW,
  files: [...Array.from({ length: direct }, (_, i) => ({ id: `d${i}`, name: `d${i}.pdf`, bytes: 1, kind: 'file' as const })),
    { id: 'z', name: 'labs.zip', bytes: 1, kind: 'zip' as const }],
});
const members = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `z/${i}`, name: `r${i}.pdf`, bytes: 1 }));
const listedZip = (platform: UploadPlatform, n: number | ReturnType<typeof members>, direct = 0) => {
  const picked = transition(initialUpload(platform), pickZip(direct)).state;
  return transition(picked, { type: 'listed', run: 1, zip: 'z', members: typeof n === 'number' ? members(n) : n });
};
const viewOf = (s: UploadState) => uploadView(s, EMPTY, NOW, uploadReview(s, EMPTY, NOW), true);
const rowsOf = (s: UploadState) => viewOf(s).files.rows;
const reading = (s: UploadState) => (s.phase === 'open' ? s.files.filter((f) => f.status.s !== 'refused') : []);
/** `n` members named `name(i)` with `bytes` each, after `from` earlier ones. */
const some = (n: number, name: (i: number) => string, bytes = 1, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `z/${from + i}`, name: name(from + i), bytes }));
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

  it('a member refused for its kind or size never displaces a readable one: 300 of them before 10 reports read the 10', () => {
    const phone = listedZip('phone', [...some(300, (i) => `n${i}.txt`), ...some(10, (i) => `r${i}.pdf`, 1, 300)]).state;
    expect(reading(phone).map((f) => f.name)).toEqual(Array.from({ length: 10 }, (_, i) => `r${300 + i}.pdf`));
    const big = 11 * 1024 * 1024;
    const web = listedZip('web', [...some(300, (i) => `big${i}.pdf`, big), ...some(10, (i) => `r${i}.pdf`, 1, 300)]).state;
    expect(reading(web)).toHaveLength(10);
  });

  it('refused members keep their own reason, each named up to the 250th; past that one line counts them', () => {
    const { state, effects } = listedZip('phone', [...some(300, (i) => `n${i}.txt`), ...some(5, (i) => `r${i}.pdf`, 1, 300)]);
    const rows = rowsOf(state);
    expect(rows.filter((r) => r.status === 'Not a PDF, photo or ZIP')).toHaveLength(250);
    expect(rows.filter((r) => r.status === 'Not read. One upload takes at most 200 files. Upload them separately.')).toEqual([expect.objectContaining({ name: '50 more files' })]);
    expect(rows).toHaveLength(250 + 5 + 1);
    expect(forgotten(effects)).toEqual(expect.arrayContaining(some(300, (i) => `n${i}.txt`).map((m) => m.id)));
  });

  it('the summary, the Files row and the progress count every member of a ZIP of 5000, and progress counts only files to read', () => {
    const { state } = listedZip('web', 5000);
    const view = viewOf(state);
    expect(view.summary).toBe('5000 files');
    expect(view.files.row).toBe('Files (5000)');
    expect(view.progress).toMatchObject({ done: 0, total: 200, line: 'Reading 0 of 200 files', zip: 'labs.zip: 0 of 200 inside' });
  });

  it('the schema refuses a count of none', () => {
    const { state } = listedZip('web', 251);
    expect(UPLOAD_STATE.safeParse(state).success).toBe(true);
    const zero = state.phase === 'open'
      ? { ...state, files: state.files.map((f) => (f.status.s === 'refused' && f.status.more ? { ...f, status: { ...f.status, more: 0 } } : f)) }
      : state;
    expect(UPLOAD_STATE.safeParse(zero).success).toBe(false);
  });
});
