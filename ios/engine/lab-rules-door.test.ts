// US-72 AC19 (lead M1): the iPhone reads the lab results rules version from the engine, never
// from a hand-kept Swift constant. Build 18 kept 4, so the engine answers 4 on release.
import { describe, expect, it } from 'vitest';
import { HEALTH_RECORDS_RULES_VERSION } from '../../packages/health-core/src/health-records-import';
import { labResultsRulesJson } from './entry';

describe('labResultsRulesJson door (US-72 AC19, lead M1)', () => {
  it("answers health-core's version as JSON, 4 today", () => {
    expect(JSON.parse(labResultsRulesJson())).toEqual({ version: HEALTH_RECORDS_RULES_VERSION });
    expect(JSON.parse(labResultsRulesJson())).toEqual({ version: 4 });
  });
});
