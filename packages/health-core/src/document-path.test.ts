import { describe, it, expect } from 'vitest';
import { buildDocumentRef, byNewestDocument, DOCUMENT_FOLDERS, extensionOf, sanitizeTitle } from './document-path';
import { DOCUMENT_TYPES } from './validation';
import { localDay } from './merge';

describe('byNewestDocument (US-14 AC8, US-73 AC12)', () => {
  const order = (docs: Array<{ id: string; documentDate?: string | null; createdAt?: string | null }>) => [...docs].sort(byNewestDocument).map((d) => d.id);

  it('on one date, the later filed first by instant, whatever the offset or precision', () => {
    // 20:00 at +13:00 is 07:00Z, earlier than 08:30Z, though its text sorts later.
    expect(order([
      { id: 'auckland', documentDate: '2026-09-14', createdAt: '2026-10-01T20:00:00+13:00' },
      { id: 'utc', documentDate: '2026-09-14', createdAt: '2026-10-01T08:30:00Z' },
    ])).toEqual(['utc', 'auckland']);
    // One instant at two precisions ties, though the texts differ.
    expect(byNewestDocument(
      { documentDate: '2026-09-14', createdAt: '2026-10-01T08:00:00Z' },
      { documentDate: '2026-09-14', createdAt: '2026-10-01T08:00:00.000Z' },
    )).toBe(0);
  });

  it('an absent or unreadable filing stamp counts as the oldest, and two such tie', () => {
    expect(order([
      { id: 'none', documentDate: '2026-09-14' },
      { id: 'garbled', documentDate: '2026-09-14', createdAt: 'yesterday' },
      { id: 'stamped', documentDate: '2026-09-14', createdAt: '2026-10-01T08:00:00Z' },
    ])[0]).toBe('stamped');
    expect(byNewestDocument({ documentDate: null, createdAt: 'x' }, { documentDate: null })).toBe(0);
  });

  it('a legacy row with no date is undated, after every dated one', () => {
    expect(order([{ id: 'legacy' }, { id: 'old', documentDate: '2020-01-01' }, { id: 'new', documentDate: '2026-01-01' }]))
      .toEqual(['new', 'old', 'legacy']);
  });
});

describe('DOCUMENT_FOLDERS', () => {
  it('maps every DocumentType to a folder', () => {
    for (const t of DOCUMENT_TYPES) expect(DOCUMENT_FOLDERS[t]).toBeTruthy();
  });

  it("Brad's three named folders + catch-all", () => {
    expect(DOCUMENT_FOLDERS.pathology_report).toBe('Lab results');
    expect(DOCUMENT_FOLDERS.scan_result).toBe('Scans');
    expect(DOCUMENT_FOLDERS.clinic_letter).toBe('Clinic letters');
    expect(DOCUMENT_FOLDERS.discharge_summary).toBe('Clinic letters');
    expect(DOCUMENT_FOLDERS.vaccination_record).toBe('Other documents');
    expect(DOCUMENT_FOLDERS.other).toBe('Other documents');
  });
});

describe('sanitizeTitle', () => {
  it('strips path separators and forbidden characters', () => {
    expect(sanitizeTitle('Lipids: fasting / "final"?')).toBe('Lipids fasting final');
  });
  it('keeps hyphens (Chest X-ray survives)', () => {
    expect(sanitizeTitle('Chest X-ray')).toBe('Chest X-ray');
  });
  it('trims trailing dots (Windows) and collapses whitespace', () => {
    expect(sanitizeTitle('  CT   head ... ')).toBe('CT head');
  });
  it('falls back when nothing survives', () => {
    expect(sanitizeTitle('///???')).toBe('Document');
  });
  it('keeps non-ASCII — an em dash or a macron is a fine file name once the Dropbox header escapes it', () => {
    expect(sanitizeTitle('GP Consultation Letter — Dr A. Example')).toBe('GP Consultation Letter — Dr A. Example');
    expect(sanitizeTitle('Letter for Hēmi Māori')).toBe('Letter for Hēmi Māori');
  });
});

describe('extensionOf', () => {
  it('lowercases and keeps short extensions', () => {
    expect(extensionOf('Scan.PDF')).toBe('.pdf');
    expect(extensionOf('photo.JPEG')).toBe('.jpeg');
  });
  it('handles missing/odd names', () => {
    expect(extensionOf(null)).toBe('');
    expect(extensionOf('no-extension')).toBe('');
  });
});

describe('buildDocumentRef', () => {
  it('builds folder/date-first names — chronological in every cloud UI', () => {
    expect(
      buildDocumentRef({
        type: 'pathology_report',
        title: 'Lipid panel',
        date: '2024-05-10',
        sourceFileName: 'results.pdf',
        contentHash: 'sha256-0123456789abcdef',
        existingRefs: [],
      }),
    ).toBe('Lab results/2024-05-10 Lipid panel 01234567.pdf');
  });

  it('suffixes collisions instead of overwriting (case-insensitive)', () => {
    const existing = ['Scans/2025-01-22 Chest X-ray 01234567.jpg', 'scans/2025-01-22 chest x-ray 01234567 (2).jpg'];
    expect(
      buildDocumentRef({
        type: 'scan_result',
        title: 'Chest X-ray',
        date: '2025-01-22',
        sourceFileName: 'IMG_001.JPG',
        contentHash: 'sha256-0123456789abcdef',
        existingRefs: existing,
      }),
    ).toBe('Scans/2025-01-22 Chest X-ray 01234567 (3).jpg');
  });

  it('caps absurdly long titles without losing the extension', () => {
    const ref = buildDocumentRef({
      type: 'clinic_letter',
      title: 'A'.repeat(300),
      date: '2026-06-10',
      sourceFileName: 'letter.pdf',
      contentHash: 'sha256-0123456789abcdef',
      existingRefs: [],
    });
    expect(ref.endsWith('.pdf')).toBe(true);
    expect(ref.split('/')[1].length).toBeLessThanOrEqual(80);
  });

  // US-65 AC2a adds " (<row id>)", 39 bytes, to such a name: clouds that cap a name at 255 bytes still take it.
  it('US-14 AC6c: 80 three-byte characters keep the mark, within 80 units and 255 bytes with a row id added', () => {
    const name = buildDocumentRef({ type: 'other', title: '\u8840'.repeat(80), date: '2026-06-10', contentHash: 'sha256-0123456789abcdef', existingRefs: [] }).split('/')[1];
    expect(name).toBe(`2026-06-10 ${'\u8840'.repeat(60)} 01234567`);
    expect(name).toHaveLength(80);
    expect(new TextEncoder().encode(name).length + 39).toBeLessThanOrEqual(255);
  });

  // US-14 AC2: the date comes from the model reading an uploaded file, so a
  // crafted PDF can make it a path. Only a real calendar day reaches the ref.
  it.each(['../../x', '2026-01-01/../../x', '..', '2026-02-30', '2026-1-1', '', null, undefined])(
    'US-14 AC2: a date that is not a calendar day (%s) falls back to today',
    (date) => {
      const ref = buildDocumentRef({
        type: 'clinic_letter',
        title: 'Letter',
        date: date as string,
        sourceFileName: 'letter.pdf',
        contentHash: 'sha256-0123456789abcdef',
        existingRefs: [],
      });
      expect(ref).toBe(`Clinic letters/${localDay(new Date())} Letter 01234567.pdf`);
      expect(ref.split('/')).toHaveLength(2);
    },
  );
});

// US-14 AC6a: a generated name never ends in a dot or a space, as `sanitizeTitle` says ("trim trailing dots
// (Windows)"), after the title's trim and after the 80-character cut. A dot, a space, a dot stripped only once
// left "Results ." and, cut just after a dot, a name ending in ".". Synthetic titles.
describe('US-14 AC6a: a generated document name does not end in a dot or a space', () => {
  // '2024-05-10 ' is 11 units and ' 01234567' 9: with no extension the day and title are cut after 71, so the title's 60th unit is the last kept.
  const ref = (title: string, sourceFileName: string | null) =>
    buildDocumentRef({ type: 'other', title, date: '2024-05-10', sourceFileName, contentHash: 'sha256-0123456789abcdef', existingRefs: [] });
  const A59 = 'A'.repeat(59);

  it.each([
    ['Results . .', 'Results'],
    ['Results. .', 'Results'],
    ['Results .\t.', 'Results'],
    ['./.', 'Document'],
    ['. . .', 'Document'],
  ])('sanitizeTitle(%j) is %j', (title, cleaned) => {
    expect(sanitizeTitle(title)).toBe(cleaned);
  });

  it.each([
    ['"./.", no extension', './.', null, 'Other documents/2024-05-10 Document 01234567'],
    ['"Results . .", no extension', 'Results . .', null, 'Other documents/2024-05-10 Results 01234567'],
    ['"Results . .", a .pdf source', 'Results . .', 'scan.pdf', 'Other documents/2024-05-10 Results 01234567.pdf'],
    ['59 letters, a dot, 21 more: cut just after the dot', `${A59}.${'B'.repeat(21)}`, null, `Other documents/2024-05-10 ${A59} 01234567`],
    ['58 letters, " .", 21 more: cut just after the dot', `${'A'.repeat(58)} .${'B'.repeat(21)}`, null, `Other documents/2024-05-10 ${'A'.repeat(58)} 01234567`],
    ['58 letters, ". ", 21 more: cut just after the space', `${'A'.repeat(58)}. ${'B'.repeat(21)}`, null, `Other documents/2024-05-10 ${'A'.repeat(58)} 01234567`],
    ['58 letters, a dot, an emoji the cut splits', `${'A'.repeat(58)}.\u{1F600}tail${'B'.repeat(20)}`, null, `Other documents/2024-05-10 ${'A'.repeat(58)} 01234567`],
  ])('the title %s gives the name ending as given', (_label, title, source, expected) => {
    expect(ref(title, source)).toBe(expected);
  });

  it.each([
    ['Results ...', 'Results'],
    ['Dr A. Example', 'Dr A. Example'],
    ['v1.2 results', 'v1.2 results'],
  ])('control: sanitizeTitle(%j) is %j, as on main', (title, cleaned) => {
    expect(sanitizeTitle(title)).toBe(cleaned);
  });

  it.each([
    ['60 letters, a dot, 20 more: cut at a letter', `${'A'.repeat(60)}.${'B'.repeat(20)}`, null, `Other documents/2024-05-10 ${'A'.repeat(60)} 01234567`],
    ['59 letters, a space, 21 more: cut just after the space', `${A59} ${'B'.repeat(21)}`, null, `Other documents/2024-05-10 ${A59} 01234567`],
    ['"Results ...", no extension', 'Results ...', null, 'Other documents/2024-05-10 Results 01234567'],
  ])('control: the title %s gives the name ending as given, as on main', (_label, title, source, expected) => {
    expect(ref(title, source)).toBe(expected);
  });
});
