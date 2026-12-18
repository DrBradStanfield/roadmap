import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { libraryLabels } from '../../packages/health-core/src/library/labels';

it('keeps the generated Swift library controls in sync with health-core', () => {
  const swift = readFileSync(new URL('../HealthRoadmap/Library/LibraryLabels.swift', import.meta.url), 'utf8');
  for (const [key, text] of Object.entries(libraryLabels)) {
    expect(swift).toContain(`static let ${key} = ${JSON.stringify(text)}`);
  }
});
