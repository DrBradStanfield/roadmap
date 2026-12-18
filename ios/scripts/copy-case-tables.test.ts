// US-71 AC14: build-engine.mjs copies every shared case table (`*-cases.json`) into the iPhone test bundle's
// Fixtures folder by one rule, so a new table needs no line in the build script.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { questionCardsResource } from '../../packages/health-core/src/question-cards';
import { copyCaseTables, writeQuestionCards } from './build-engine.mjs';

const repo = join(__dirname, '..', '..');
const work = mkdtempSync(join(tmpdir(), 'copy-case-tables-test-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('copyCaseTables (US-71 AC14)', () => {
  it('copies each *-cases.json byte for byte, sorted, and nothing else', () => {
    const from = join(work, 'from');
    const to = join(work, 'to');
    mkdirSync(from);
    mkdirSync(to);
    writeFileSync(join(from, 'zeta-cases.json'), '{"z":1}\n');
    writeFileSync(join(from, 'alpha-cases.json'), '{"a":[1,2]}');
    writeFileSync(join(from, 'shared-constants.json'), '{}');
    writeFileSync(join(from, 'inputs.ts'), 'export {};');
    writeFileSync(join(from, 'cases.json.bak'), '{}');

    expect(copyCaseTables(from, to)).toEqual(['alpha-cases.json', 'zeta-cases.json']);
    expect(readdirSync(to).sort()).toEqual(['alpha-cases.json', 'zeta-cases.json']);
    expect(readFileSync(join(to, 'alpha-cases.json'), 'utf8')).toBe('{"a":[1,2]}');
    expect(readFileSync(join(to, 'zeta-cases.json'), 'utf8')).toBe('{"z":1}\n');
  });

  it('copies the tables the iPhone replays today from health-core', () => {
    const to = join(work, 'real');
    mkdirSync(to);
    const copied = copyCaseTables(join(repo, 'packages/health-core/src/__fixtures__'), to);
    for (const table of [
      'chat-thread-read-cases.json',
      'chat-turn-cases.json',
      'chat-undo-cases.json',
      'document-blocks-cases.json',
      'document-key-cases.json',
      'document-original-cases.json',
      'engine-failure-cases.json',
      'erase-machine-cases.json',
      'medication-review-cases.json',
      'medicine-sheet-cases.json',
      'onboarding-steps-cases.json',
      'trend-range-cases.json',
      'typed-number-cases.json',
    ]) {
      expect(copied).toContain(table);
    }
  });
});

it('generates the current question cards and catches a stale iPhone resource (US-77 AC12)', () => {
  const expected = JSON.stringify(questionCardsResource()) + '\n';
  writeQuestionCards(work);
  expect(readFileSync(join(work, 'question-cards.json'), 'utf8')).toBe(expected);
  // A clean checkout has no generated engine resources yet.
  const engine = join(repo, 'ios/HealthRoadmap/Engine');
  const resource = join(engine, 'question-cards.json');
  if (existsSync(resource) || existsSync(join(engine, 'health-engine.js'))) {
    expect(readFileSync(resource, 'utf8'), 'Run node ios/scripts/build-engine.mjs').toBe(expected);
  }
});
