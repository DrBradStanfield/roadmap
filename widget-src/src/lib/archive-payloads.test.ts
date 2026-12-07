/**
 * US-35 AC6, US-25 AC43: the web's upload hashes a file to the same document key as the
 * connector and the iPhone: each case in health-core's generated table
 * (packages/health-core/src/__fixtures__/document-key-cases.json).
 */
import { describe, expect, it } from 'vitest';
import cases from '../../../packages/health-core/src/__fixtures__/document-key-cases.json';
import { sha256Blob } from './archive-payloads';

describe('US-35 AC6: sha256Blob', () => {
  it('gives each table case its key', async () => {
    expect(cases.cases.length).toBeGreaterThan(0);
    for (const { base64, key } of cases.cases) {
      expect(await sha256Blob(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]))).toBe(key);
    }
  });
});
