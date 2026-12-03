/**
 * US-25 AC43: one list of short month names, health-core's SHORT_MONTHS (record-time.ts), for the
 * screening cards' due month, the upload's day words, the web's month pickers and the iPhone
 * engine's chat edit words. The copies these files held were the same twelve strings.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { monthLabel } from './colonoscopy-schedule';
import { SHORT_MONTHS } from './record-time';
import { longDate } from './upload-text';

const READERS = [
  'packages/health-core/src/colonoscopy-schedule.ts',
  'packages/health-core/src/upload-text.ts',
  'widget-src/src/lib/constants.ts',
  'ios/engine/chat-edits.ts',
];

describe('US-25 AC43: one short month list', () => {
  it('is the twelve English short names', () => {
    expect(SHORT_MONTHS).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    expect(monthLabel(new Date(2029, 6, 1))).toBe('Jul 2029');
    expect(longDate('2019-01-05')).toBe('5 Jan 2019');
  });

  it('each reader imports it and keeps no copy of its own', () => {
    for (const file of READERS) {
      const code = readFileSync(join(__dirname, '../../..', file), 'utf8');
      expect(code, file).toMatch(/\bSHORT_MONTHS\b/);
      expect(code, file).not.toMatch(/['"]Jan['"]/);
    }
  });
});
