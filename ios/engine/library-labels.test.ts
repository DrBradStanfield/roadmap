import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { libraryLabels } from '../../packages/health-core/src/library/labels';

it('keeps the Swift library controls in sync with health-core', () => {
  const swift = readFileSync(new URL('../HealthRoadmap/Library/LibraryLabels.swift', import.meta.url), 'utf8');
  const { guides, sources, unavailable } = libraryLabels;
  const declarations = swift.split('\n').map(line => line.trim()).filter(line => line.startsWith('static let '));
  const expected = Object.entries({ guides, sources, unavailable }).map(([key, text]) =>
    `static let ${key} = ${JSON.stringify(text)}`);
  expect(declarations.sort(), 'Swift library controls must match health-core library/labels.ts').toEqual(expected.sort());
});
