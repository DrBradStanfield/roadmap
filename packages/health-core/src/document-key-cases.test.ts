/**
 * US-35 AC6, US-25 AC43: a document's dedup key is 'sha256-<lowercase hex>' of its bytes, on
 * every surface. The table holds known bytes (base64) and their key; the web's sha256Blob
 * (widget-src/src/lib/archive-payloads.test.ts), the connector's file_results (below) and the
 * iPhone's LabFileReader.contentHash (DocumentKeyTableTests.swift, Swift's own SHA-256) are each
 * checked against it. The Swift test's `tableSHA256` must equal the committed table's hash, so a
 * table regenerated without checking the phone fails here, in CI, which runs no Swift.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) set `tableSHA256` in
 * DocumentKeyTableTests.swift to `shasum -a 256` of the new table; (3) run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentKey } from './document-rows';
import { createEmptyFile } from './roadmap-file';
import { fileResultsBundle } from './mcp-import-file-results';

const BYTES: Uint8Array[] = [
  new Uint8Array(0),
  new TextEncoder().encode('abc'),
  Uint8Array.from({ length: 256 }, (_, i) => i),
  Uint8Array.from({ length: 4099 }, (_, i) => (i * 31 + 7) % 256),
];

const hexOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function generate() {
  return {
    reference: "packages/health-core/src/document-rows.ts documentKey; Node's SHA-256",
    cases: BYTES.map((bytes) => ({ base64: Buffer.from(bytes).toString('base64'), key: documentKey(hexOf(bytes)) })),
  };
}

const table = (): { cases: { base64: string; key: string }[] } => JSON.parse(readFileSync(join(__dirname, '__fixtures__/document-key-cases.json'), 'utf8'));

describe('US-35 AC6: the document key cases', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/document-key-cases.json');
  });

  it('matches the hash the Swift test was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/document-key-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/DocumentKeyTableTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the Swift test, then update tableSHA256').toBe(hash);
  });

  it('documentKey prefixes the hex unchanged', () => {
    expect(documentKey('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')).toBe('sha256-e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('file_results keys a document by the sha256 the assistant sends, as the table does', () => {
    const now = '2026-09-01T09:00:00Z';
    for (const { base64, key } of table().cases) {
      const sha256 = hexOf(Buffer.from(base64, 'base64'));
      const bundle = fileResultsBundle(
        { sourceFileName: 'letter.pdf', classification: 'other', document: { title: 'Letter', type: 'other', date: null, sha256 } },
        createEmptyFile({ deviceId: 'test', now }), { now },
      );
      if ('refusal' in bundle) throw new Error(bundle.refusal);
      expect(bundle.files[0].contentHash).toBe(key);
    }
  });
});
