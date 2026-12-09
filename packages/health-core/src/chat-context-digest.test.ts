// Pinned so CI, which runs in UTC, reads the same day as the digests did (see record-plan.test.ts).
process.env.TZ = 'Pacific/Auckland';

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GOLDEN_NOW } from './blood-table.fixtures';
import { buildChatContextJson } from './chat-context';
import { contextDigests } from './chat-context-digest.fixtures';
import { roadmapToolResults } from './run-roadmap';

/**
 * US-77 AC15: every chat but the iPhone app's reads what it read before the record composition came in. The
 * digests in chat-context.full-digest.json were written by the code before it (origin/claude/record-build at
 * 63009f99c's chat-context.ts and run-roadmap.ts, run through contextDigests), one per golden and grid record:
 * the context and run_roadmap's web result for two stated values. A change to what the web chat reads breaks it;
 * one made on purpose rewrites the file in the same commit, with its reason.
 */
const PINNED: Record<string, string> = JSON.parse(readFileSync(`${__dirname}/chat-context.full-digest.json`, 'utf8'));

describe("US-77 AC15: the web chat's context, byte for byte as before", () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(GOLDEN_NOW); });
  afterAll(() => { vi.useRealTimers(); });

  it('each record digests as the code before the record composition did', () => {
    const now = contextDigests((p) => buildChatContextJson(p), (b, g) => roadmapToolResults(b, g), GOLDEN_NOW.toISOString());
    expect(Object.keys(now).length).toBeGreaterThan(300);
    expect(now).toEqual(PINNED);
  });
});
