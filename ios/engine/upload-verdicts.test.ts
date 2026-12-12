// Shared upload PR 3 (US-52 AC7): the optional door uploadVerdictsJson answers the phone's
// golden pins (packages/health-core/src/__fixtures__/upload-decisions.json, unedited), in order.
import { describe, expect, it } from 'vitest';
import table from '../../packages/health-core/src/__fixtures__/upload-decisions.json';
import { fileVerdict } from '../../packages/health-core/src/upload-rules';
import { uploadVerdictsJson } from './entry';

describe('uploadVerdictsJson (optional door)', () => {
  it('answers the phone\'s verdicts for each pinned file and ZIP member, in order, with its limits', () => {
    const files = [
      ...table.fileSizes.rows.map(({ name, bytes }) => ({ name, bytes })),
      ...table.fileKinds.rows.map(({ name }) => ({ name, bytes: 1 })),
    ];
    const answer = JSON.parse(uploadVerdictsJson(JSON.stringify({ files, zipMembers: table.zipMembers.rows.map((r) => r.path) })));
    expect(answer.limits).toMatchObject(table.limits.phone);
    expect(answer.files).toEqual([
      ...table.fileSizes.rows.map((r) => (r.phone === 'fits' ? 'keep' : 'tooLarge')),
      ...table.fileKinds.rows.map((r) => (r.phone === 'unsupported' ? 'unsupported' : 'keep')),
    ]);
    expect(answer.zipMembers.map((v: string) => v === 'keep')).toEqual(table.zipMembers.rows.map((r) => r.phone));
  });

  it('answers empty lists for a request that names none', () => {
    expect(JSON.parse(uploadVerdictsJson('{}'))).toMatchObject({ files: [], zipMembers: [] });
  });

  // US-52 AC19: the reader's other limits and kinds come from the engine, a folder's walk keeping what a direct pick keeps.
  it('answers the kinds a picked file is read as, with their types, and the reader\'s page and photo limits', () => {
    const answer = JSON.parse(uploadVerdictsJson('{}'));
    expect(answer.fileTypes).toEqual({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic' });
    for (const ext of Object.keys(answer.fileTypes)) expect(fileVerdict({ name: `a.${ext}`, bytes: 1, platform: 'phone' }), ext).toBe('keep');
    for (const ext of ['txt', 'gif', 'zip.txt']) expect(fileVerdict({ name: `a.${ext}`, bytes: 1, platform: 'phone' }), ext).toBe('unsupported');
    expect(answer.limits).toMatchObject({ pdfPages: 20, textPageChars: 100_000, photoPx: 2000, filesPerPick: 200 });
  });

  it('US-52 AC19 sends the scanned PDF limits with the photo limit', () => {
    expect(JSON.parse(uploadVerdictsJson('{}')).limits).toMatchObject({
      pdfRenderScale: 1.5, pdfMaxRenderSide: 2000, pdfJpegQuality: 0.8, photoPx: 2000,
    });
  });

  // US-52 AC24: the PDF text threshold travels with the limits; the phone reads 50 when an older engine sends none.
  it('answers the PDF page-text threshold with the limits', () => {
    expect(JSON.parse(uploadVerdictsJson('{}')).limits.textPageThreshold).toBe(50);
  });
});
