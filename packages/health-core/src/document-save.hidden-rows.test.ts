// US-65 AC2a: a Save that keeps an original works on a record holding a document row whose fileRef
// this build cannot read (US-65 AC1), and never puts the new original on a name a stored row may hold
// (document-path.ts, US-14). Synthetic bytes and names only.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createEmptyFile, type FileDocument, type RoadmapFile } from './roadmap-file';
import { committedFile, saveDocuments, type DocumentPayload, type DocumentSaveIO } from './document-save';
import { isReadableRow } from './readable-rows';
import { migrateFile } from './migrate';

const NOW = '2026-02-01T00:00:00.000Z';
const FOLDER = 'Clinic letters';
const bytes = (text: string) => new TextEncoder().encode(text);
const hashOf = (b: Uint8Array) => `sha256-${createHash('sha256').update(b).digest('hex')}`;
/** The part of a new original's name that comes from its bytes (US-14 AC6c). */
const mark = (text: string) => hashOf(bytes(text)).slice(7, 15);
const LETTER = `2026-01-01 Synthetic letter ${mark('new letter bytes Synthetic letter')}`;
const BASE = `${LETTER}.pdf`;
const NAME = `${FOLDER}/${BASE}`;
/** The new original's name on a record holding a fileRef that is not text: its own row's id added. */
const TAGGED = `Clinic letters/${LETTER} (doc-1).pdf`;
const NFC = 'Lettre synth\u00e9tique';
const letter = (title = 'Synthetic letter', sourceFileName = 'synthetic.pdf'): DocumentPayload<Uint8Array> => ({
  documentType: 'clinic_letter', title, documentDate: '2026-01-01',
  contentMd: 'Synthetic note', metadata: {}, sourceFileName, file: bytes(`new letter bytes ${title}`),
});
/** An older scan row; `over` sets the fields under test, any JSON as a hand edit could leave. */
const older = (id: string, over: Record<string, unknown>) => ({
  id, title: 'Older scan', type: 'scan_result', date: '2025-06-01', fileRef: 'Scans/2025-06-01 Older scan.jpg',
  contentHash: hashOf(bytes(`bytes of ${id}`)), mimeType: 'image/jpeg', extractedText: '', addedAt: '2025-06-01T00:00:00.000Z',
  metadata: {}, sourceFileName: 'older.jpg', ...over,
}) as unknown as FileDocument;
const recordWith = (documents: FileDocument[]): RoadmapFile => {
  const file = createEmptyFile({ deviceId: 'test', now: '2026-01-01T00:00:00.000Z' });
  file.documents = documents;
  return migrateFile(file, { deviceId: 'test', now: NOW });
};
async function save(file: RoadmapFile, payloads = [letter()]) {
  const written: string[] = [];
  let n = 0;
  const io: DocumentSaveIO<Uint8Array> = {
    stopped: () => false, hash: async (b) => hashOf(b), write: async (ref) => void written.push(ref),
    mimeType: () => 'application/pdf', now: () => NOW, newId: () => `doc-${++n}`,
  };
  const plan = await saveDocuments(file, payloads, io);
  return { written, saved: plan.saved, unstored: plan.unstored, after: committedFile(file, plan) };
}
const filler = (count: number) => Array.from({ length: count }, (_, i) => `Scans/filler ${i}.jpg`);

describe('US-65 AC2a: a Save that keeps an original, on a record holding a document row whose fileRef is not text', () => {
  // Every shape the review probes tried (rounds 1 and 2), and the plain ones. Each holds the new original's own
  // name, its pieces, an id, or nothing. The new name holds the new row's id, so no stored row can hold it.
  it.each<[string, unknown, string?]>([
    ['a number (42)', 42],
    ['true', true],
    ['an empty list', []],
    ['an object holding another path', { path: 'x' }],
    ['a list holding another path', ['Scans/x.jpg']],
    ['a list holding the name', [NAME]],
    ['an object holding the name', { path: NAME }],
    ['an object holding the name in upper case', { path: NAME.toUpperCase() }],
    ['an object whose key is the name', { [NAME]: true }],
    ['the name in two pieces, as splitDocumentRef returns it', { folder: FOLDER, name: BASE }],
    ['the name as a list of path segments', [FOLDER, BASE]],
    ['Dropbox metadata with a leading slash', { path_display: `/${NAME}` }],
    ['Dropbox metadata in lower case', { path_lower: `/${NAME.toLowerCase()}` }],
    ['a Dropbox id only', { id: 'id:AAAAsyntheticid01' }],
    ['a Google Drive id only', { driveId: '1SyntheticDriveFileId' }],
    ['a URL-encoded path', { url: `https://example.invalid/${encodeURI(NAME)}` }],
    ['a list of 10,000 values, the name last', [...filler(9_998), NAME]],
    ['a list of 10,001 values, the name last', [...filler(9_999), NAME]],
    ['the name 200 lists deep', Array.from({ length: 200 }).reduce<unknown>((acc) => [acc], NAME)],
    ['an object holding the name in NFD, the upload titled in NFC', { path: `${FOLDER}/2026-01-01 ${NFC.normalize('NFD')} ${mark(`new letter bytes ${NFC}`)}.pdf` }, NFC],
  ])('a fileRef that is %s: the new original is written under a name holding its own row id; the hidden row stays as it was', async (_, fileRef, title) => {
    const file = recordWith([older('old', { fileRef })]);
    expect(isReadableRow('documents', file.documents[0])).toBe(false);
    const before = JSON.stringify(file.documents[0]);
    const { written, saved, unstored, after } = await save(file, [letter(title)]);
    const shown = title ?? 'Synthetic letter';
    const name = `${FOLDER}/2026-01-01 ${shown} ${mark(`new letter bytes ${shown}`)} (doc-1).pdf`;
    expect(written).toEqual([name]);
    expect(saved.map((d) => [d.id, d.fileRef])).toEqual([['doc-1', name]]);
    expect(unstored).toBe(0);
    expect(JSON.stringify(after.documents[0])).toBe(before);
    expect(after.documents).toHaveLength(2);
  });

  it.each([
    ['first', ['bad', 'held']],
    ['last', ['held', 'bad']],
    ['between two readable rows', ['held', 'bad', 'other']],
  ])('the row with a non-text fileRef %s: the name holds the row id, and text names stay taken too', async (_, order) => {
    const rows: Record<string, FileDocument> = {
      bad: older('bad', { fileRef: { id: 'id:x' } }), held: older('held', { fileRef: NAME.toUpperCase() }), other: older('other', {}),
    };
    const { written } = await save(recordWith(order.map((k) => rows[k])));
    expect(written).toEqual([`Clinic letters/${LETTER} (2) (doc-1).pdf`]);
  });

  it('a deleted row whose fileRef is not text counts too', async () => {
    const { written } = await save(recordWith([older('old', { fileRef: { path: NAME }, deleted: true })]));
    expect(written).toEqual([TAGGED]);
  });

  it('two originals in one Save: each name holds its own row id', async () => {
    const { written, saved } = await save(recordWith([older('old', { fileRef: 42 })]), [letter(), letter('Second letter')]);
    expect(written.sort()).toEqual([`Clinic letters/2026-01-01 Second letter ${mark('new letter bytes Second letter')} (doc-2).pdf`, TAGGED]);
    expect(saved.map((d) => d.id)).toEqual(['doc-1', 'doc-2']);
  });

  it('two originals with one title in one Save: each takes its own row id, and neither takes " (2)"', async () => {
    const { written } = await save(recordWith([older('old', { fileRef: 42 })]), [letter(), { ...letter(), file: bytes('other bytes, same title') }]);
    expect(written).toEqual([TAGGED, `Clinic letters/2026-01-01 Synthetic letter ${mark('other bytes, same title')} (doc-2).pdf`]);
  });

  it('a source file with no extension: the row id ends the name', async () => {
    const { written } = await save(recordWith([older('old', { fileRef: 42 })]), [letter('Synthetic letter', 'synthetic')]);
    expect(written).toEqual([`Clinic letters/${LETTER} (doc-1)`]);
  });
});

// Records whose every fileRef is text or empty: names as before, no id.
describe('US-65 AC2a controls: every fileRef text or empty', () => {
  it('a hidden row whose fileRef is text still holds its name: the new original takes " (2)"', async () => {
    const file = recordWith([older('old', { fileRef: NAME, sourceFileName: 42 })]);
    expect(isReadableRow('documents', file.documents[0])).toBe(false);
    const { written } = await save(file);
    expect(written).toEqual([`Clinic letters/${LETTER} (2).pdf`]);
  });

  it.each([
    ['0', 0],
    ['false', false],
    ['null', null],
    ['empty text', ''],
  ])('a fileRef that is %s holds no name: the new original keeps its own name', async (_, fileRef) => {
    const { written } = await save(recordWith([older('old', { fileRef })]));
    expect(written).toEqual([NAME]);
  });

  it('a readable older row under another name: the new original keeps its own name', async () => {
    const { written } = await save(recordWith([older('old', {})]));
    expect(written).toEqual([NAME]);
  });
});
