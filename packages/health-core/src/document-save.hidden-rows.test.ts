// US-65 AC2a: a Save that keeps an original works on a record holding a document row this build
// cannot read (US-65 AC1), and still never puts the new original on a name a row already holds
// (document-path.ts, US-14). Synthetic bytes and names only.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createEmptyFile, type FileDocument, type RoadmapFile } from './roadmap-file';
import { committedFile, saveDocuments, type DocumentPayload, type DocumentSaveIO } from './document-save';
import { isReadableRow } from './readable-rows';
import { migrateFile } from './migrate';

const NOW = '2026-02-01T00:00:00.000Z';
const NAME = 'Clinic letters/2026-01-01 Synthetic letter.pdf';
const bytes = (text: string) => new TextEncoder().encode(text);
const hashOf = (b: Uint8Array) => `sha256-${createHash('sha256').update(b).digest('hex')}`;
const letter = (): DocumentPayload<Uint8Array> => ({
  documentType: 'clinic_letter', title: 'Synthetic letter', documentDate: '2026-01-01',
  contentMd: 'Synthetic note', metadata: {}, sourceFileName: 'synthetic.pdf', file: bytes('new letter bytes'),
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
async function save(file: RoadmapFile) {
  const written: string[] = [];
  let n = 0;
  const io: DocumentSaveIO<Uint8Array> = {
    stopped: () => false, hash: async (b) => hashOf(b), write: async (ref) => void written.push(ref),
    mimeType: () => 'application/pdf', now: () => NOW, newId: () => `doc-${++n}`,
  };
  const plan = await saveDocuments(file, [letter()], io);
  return { written, saved: plan.saved.map((d) => d.fileRef), unstored: plan.unstored, after: committedFile(file, plan) };
}

describe('US-65 AC2a: a Save that keeps an original, on a record holding a hidden document row', () => {
  it.each([
    ['a number (42)', 42],
    ['an object', { path: 'x' }],
    ['true', true],
    ['a list', ['Scans/x.jpg']],
  ])('a fileRef that is %s: the new original is written and filed; the hidden row stays as it was', async (_, fileRef) => {
    const file = recordWith([older('old', { fileRef })]);
    expect(isReadableRow('documents', file.documents[0])).toBe(false);
    const before = JSON.stringify(file.documents[0]);
    const { written, saved, unstored, after } = await save(file);
    expect(written).toEqual([NAME]);
    expect(saved).toEqual([NAME]);
    expect(unstored).toBe(0);
    expect(JSON.stringify(after.documents[0])).toBe(before);
    expect(after.documents.map((d) => d.fileRef)).toEqual([fileRef, NAME]);
  });

  it('a hidden row whose fileRef is text still holds its name: the new original takes " (2)" and overwrites nothing', async () => {
    const file = recordWith([older('old', { fileRef: NAME, sourceFileName: 42 })]);
    expect(isReadableRow('documents', file.documents[0])).toBe(false);
    const { written } = await save(file);
    expect(written).toEqual(['Clinic letters/2026-01-01 Synthetic letter (2).pdf']);
  });

  it.each([
    ['first', ['bad', 'held']],
    ['last', ['held', 'bad']],
    ['on both sides', ['bad', 'held', 'bad2']],
  ])('the hidden row %s, beside a readable row holding the name: " (2)", the readable name kept', async (_, order) => {
    const rows: Record<string, FileDocument> = {
      bad: older('bad', { fileRef: 42 }), bad2: older('bad2', { fileRef: { path: 'x' } }), held: older('held', { fileRef: NAME.toUpperCase() }),
    };
    const { written } = await save(recordWith(order.map((k) => rows[k])));
    expect(written).toEqual(['Clinic letters/2026-01-01 Synthetic letter (2).pdf']);
  });

  it('a readable older row under another name: the new original keeps its own name', async () => {
    const { written } = await save(recordWith([older('old', {})]));
    expect(written).toEqual([NAME]);
  });
});
