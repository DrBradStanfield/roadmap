import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('US-73 AC30 hands VoiceOver focus to the requested row on appearance or a new jump', () => {
  const source = (name: string) => readFileSync(join(__dirname, '../HealthRoadmap/MyData', name + '.swift'), 'utf8');
  expect(source('MyDataView+Top')).toContain('pendingScreening = due.id');
  expect(source('ScreeningsSection')).toMatch(/\.onChange\(of: pendingScreening, initial: true\).*?guard .*? == record\.id else .*?focus = record\.id\s+pendingScreening = nil/s);
});

it('US-73 AC30 expires an unclaimed focus request when the jump finishes', () => {
  const top = readFileSync(join(__dirname, '../HealthRoadmap/MyData/MyDataView+Top.swift'), 'utf8');
  expect(top).toMatch(/proxy\.scrollTo\(due\.id, anchor: \.center\)\s*} completion: \{\s*if pendingScreening == due\.id \{ pendingScreening = nil \}/);
});
