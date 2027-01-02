import { describe, expect, it } from 'vitest';
import type { FileDocument } from '../../packages/health-core/src/roadmap-file';
import { screenJson } from './entry';
import { documentShelf } from './documents';
import { newRecord } from './my-data';

const NOW = '2026-10-21T08:00:00.000Z';

function doc(id: string, over: Partial<FileDocument> = {}): FileDocument {
  return {
    id, title: `Doc ${id}`, type: 'clinic_letter', date: '2026-01-01', fileRef: '', contentHash: '', mimeType: '',
    extractedText: `# ${id}`, addedAt: '2026-10-01T00:00:00.000Z', ...over,
  };
}

function shelf(documents: FileDocument[]) {
  const record = { ...newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), documents };
  return (JSON.parse(screenJson(JSON.stringify(record), NOW, 'phone', '{}')) as { myData: { documents: { scans: Array<Record<string, unknown>>; others: Array<Record<string, unknown>> } } }).myData.documents;
}

describe('My health documents (US-73 AC12)', () => {
  it('lists scan results apart from letters and other documents, each newest first, an undated one last', () => {
    const { scans, others } = shelf([
      doc('old-letter', { date: '2025-03-02' }),
      doc('scan', { type: 'scan_result', date: '2026-05-01' }),
      doc('undated', { type: 'discharge_summary', date: null }),
      doc('new-letter', { date: '2026-09-14' }),
      doc('older-scan', { type: 'scan_result', date: '2024-01-01' }),
    ]);
    expect(scans.map((d) => d.id)).toEqual(['scan', 'older-scan']);
    expect(others.map((d) => d.id)).toEqual(['new-letter', 'old-letter', 'undated']);
    expect(others[2]).toMatchObject({ day: null, typeLabel: 'Discharge Summary' });
  });

  it('leaves out deleted documents and lab-report archive rows, by the flag or the legacy signature', () => {
    const { scans, others } = shelf([
      doc('kept'),
      doc('deleted', { deleted: true }),
      doc('flagged', { type: 'pathology_report', title: 'Blood test results', fileRef: 'Lab results/x.pdf', metadata: { labArchive: true } }),
      doc('legacy', { type: 'pathology_report', title: 'Blood test results', extractedText: '' }),
      doc('pathology', { type: 'pathology_report', title: 'Histology', extractedText: 'Benign.' }),
    ]);
    expect(scans).toEqual([]);
    expect(others.map((d) => d.id)).toEqual(['kept', 'pathology']);
  });

  it('gives each row its title, label, day, markdown and file name, and names an original only when the cloud holds one', () => {
    const { others } = shelf([
      doc('with', { title: 'Cardiology follow-up', date: '2026-09-14', fileRef: 'Clinic letters/2026-09-14 Cardiology follow-up.pdf', mimeType: 'application/pdf', sourceFileName: 'Letter.pdf', extractedText: '# Letter' }),
      doc('without', { date: '2026-01-01' }),
    ]);
    expect(others[0]).toEqual({
      id: 'with', title: 'Cardiology follow-up', typeLabel: 'Clinic Letter', day: '2026-09-14', content: '# Letter', sourceFileName: 'Letter.pdf',
      blocks: [{ kind: 'heading', level: 1, text: 'Letter' }],
      original: { name: '2026-09-14 Cardiology follow-up.pdf', mimeType: 'application/pdf', previewName: '2026-09-14 Cardiology follow-up.pdf' },
    });
    expect(others[1]).toMatchObject({ original: null, sourceFileName: null });
  });

  it('a legacy row with no title, date, text or file still draws beside valid measurements and the other rows', () => {
    const legacy = { id: 'legacy', type: 'clinic_letter' } as unknown as FileDocument;
    const untyped = { id: 'untyped', title: 'Old note', date: '2024-01-01' } as unknown as FileDocument;
    const record = {
      ...newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      measurements: [{ id: 'w1', metricType: 'weight', value: 80, recordedAt: '2026-10-01', createdAt: '2026-10-01T08:00:00Z', source: 'manual', status: 'active', correctsId: null }],
      documents: [legacy, untyped, doc('valid', { date: '2026-09-14' })],
    };
    const screen = JSON.parse(screenJson(JSON.stringify(record), NOW, 'phone', '{}')) as {
      myData: { vitals: Array<{ metric: string; latest: { value: string } | null }>; documents: { others: Array<Record<string, unknown>> } };
    };
    expect(screen.myData.vitals.find((row) => row.metric === 'weight')?.latest?.value).toBe('80.0');
    expect(screen.myData.documents.others.map((d) => d.id)).toEqual(['valid', 'untyped', 'legacy']);
    expect(screen.myData.documents.others[2]).toEqual({ id: 'legacy', title: '', typeLabel: 'Clinic Letter', day: null, content: '', blocks: [], sourceFileName: null, original: null });
    expect(screen.myData.documents.others[1]).toMatchObject({ title: 'Old note', typeLabel: 'Document', content: '' });
  });

  it('a field of the wrong type reads as the default: a date that is no text is undated, a title or text that is none is empty', () => {
    const mistyped = { id: 'mistyped', type: 7, title: null, date: 20260101, extractedText: { md: 'x' }, fileRef: 3, mimeType: null, addedAt: 1, sourceFileName: 9 } as unknown as FileDocument;
    const file = { ...newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), documents: [mistyped, doc('valid', { date: '2026-09-14' })] };
    const { others } = documentShelf(file);
    expect(others.map((d) => d.id)).toEqual(['valid', 'mistyped']);
    expect(others[1]).toEqual({ id: 'mistyped', title: '', typeLabel: 'Document', day: null, content: '', blocks: [], sourceFileName: null, original: null });
    expect(() => JSON.stringify(others)).not.toThrow();
  });

  it('US-14 AC14: each original carries the name Quick Look may open it under, or null to keep it closed', () => {
    const at = (fileRef: string, mimeType: string) => doc(fileRef, { fileRef: `Other documents/${fileRef}`, mimeType });
    const { others } = shelf([
      at('Letter.PDF', ''), at('Scan', 'Image/PNG; charset=binary'), at('Photo', 'image/jpeg'),
      at('Chart.svg', 'image/svg+xml'), at('Page', 'text/html'), at('Untyped', ''), at('Letter.pdf', 'text/html'), at('Diagram.svg', 'image/png'), at('Scan.jpg', 'image/jpg'),
    ]);
    const names = Object.fromEntries(others.map((d) => [d.id, (d.original as { previewName: string | null }).previewName]));
    expect(names).toEqual({
      'Letter.PDF': 'Letter.PDF', Scan: 'Scan.png', Photo: 'Photo.jpeg',
      'Chart.svg': null, Page: null, Untyped: null, 'Letter.pdf': null, 'Diagram.svg': null, 'Scan.jpg': null,
    });
  });

  it('an empty record lists none', () => {
    expect(shelf([])).toEqual({ scans: [], others: [] });
  });

  it('US-14 AC19: a lab unit keeps its star, in a line and in a table, and code and emphasis stay as they are', () => {
    const { others } = shelf([doc('labs', { title: 'Labs', extractedText: 'White cells 6.1 10*3/uL, platelets 250 10*9/L, *flagged*, `10*3`\n\n| Test | Unit |\n|---|---|\n| WBC | 10*3/uL |' })]);
    expect(others[0].blocks).toEqual([
      { kind: 'paragraph', text: 'White cells 6.1 10\\*3/uL, platelets 250 10\\*9/L, *flagged*, `10*3`' },
      { kind: 'table', rows: [['Test', 'Unit'], ['WBC', '10\\*3/uL']] },
    ]);
  });

  it.each([
    ['one unit', 'WBC 5.1 10**9/L', String.raw`WBC 5.1 10\*\*9/L`],
    ['two units in one line', 'WBC 5.1 10**9/L, platelets 250 x10**9/L', String.raw`WBC 5.1 10\*\*9/L, platelets 250 x10\*\*9/L`],
    ['one star and two stars', '5.1 10*9/L, 5.1*10**9/L', String.raw`5.1 10\*9/L, 5.1\*10\*\*9/L`],
    ['code', '`10**9/L`, ``10**9/L``', '`10**9/L`, ``10**9/L``'],
    ['bold round a unit', '**10*9/L** **WBC 10**9/L**', String.raw`**10\*9/L** **WBC 10\*\*9/L**`],
    ['bold beside a unit', '**LDL** 10**9/L **high**', String.raw`**LDL** 10\*\*9/L **high**`],
    ['a unit already escaped', String.raw`10\*\*9/L, 10\*9/L`, String.raw`10\*\*9/L, 10\*9/L`],
    ...['2**3', 'take **5** mg', '10 **5** 3', '1**2**3', '10**5**3', '**Vitamin B12**250', '**Ward 10**3'].map((same) => [same, same, same]),
  ])('US-14 AC19: two stars in a unit, %s', (_name, written, sent) => {
    const { others } = shelf([doc('labs', { title: 'Labs', extractedText: `${written}\n\n| Unit | ${written} |` })]);
    expect(others[0].blocks).toEqual([{ kind: 'paragraph', text: sent }, { kind: 'table', rows: [['Unit', sent]] }]);
  });

  it('US-14 AC19: a stray mark reaches no other cell, and a title with a unit is still not drawn twice', () => {
    const { others } = shelf([doc('odd', { title: 'WBC 10*3/uL', extractedText: '# WBC 10*3/uL\n- Patient`s 1*2\n- ``a ` 1*2``\n\n| Patient`s | `10*3` |' })]);
    expect(others[0].blocks).toEqual([
      { kind: 'bullets', items: ['Patient`s 1\\*2', '``a ` 1*2``'] },
      { kind: 'table', rows: [['Patient`s', '`10*3`']] },
    ]);
  });

  it('US-14 AC17: sends each document\'s blocks under the iPhone\'s rules, a first heading that repeats the title left out', () => {
    const { others } = shelf([doc('letter', { title: 'Clinic Letter', date: '2026-02-01', extractedText: '# Clinic Letter\n##### Notes\n+ seen\n1) recheck\none\ntwo' })]);
    expect(others[0].blocks).toEqual([
      { kind: 'heading', level: 5, text: 'Notes' },
      { kind: 'bullets', items: ['seen'] },
      { kind: 'numbered', items: [{ marker: '1)', text: 'recheck' }] },
      { kind: 'paragraph', text: 'one\ntwo' },
    ]);
  });
});
