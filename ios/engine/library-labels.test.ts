import { readCode } from '../../tests/source-code.mjs';
import { expect, it } from 'vitest';
import { libraryLabels } from '../../packages/health-core/src/library/labels';

it('keeps the Swift library controls in sync with health-core', () => {
  const swift = readCode(new URL('../HealthRoadmap/Library/LibraryLabels.swift', import.meta.url));
  const { sources, unavailable } = libraryLabels;
  const declarations = swift.split('\n').map(line => line.trim()).filter(line => line.startsWith('static let '));
  const expected = Object.entries({ sources, unavailable }).map(([key, text]) =>
    `static let ${key} = ${JSON.stringify(text)}`);
  expect(declarations.sort(), 'Swift library controls must match health-core library/labels.ts').toEqual(expected.sort());
});
