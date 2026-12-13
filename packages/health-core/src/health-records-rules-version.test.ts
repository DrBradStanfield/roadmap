// US-72, lead M1: the lab results rules version the iPhone reads from the engine. A change to the
// codes the import reads fails here: bump HEALTH_RECORDS_RULES_VERSION with it (so phones read
// every result again), then update both lines below together.
import { describe, expect, it } from 'vitest';
import { HEALTH_RECORDS_LOINC, HEALTH_RECORDS_RULES_VERSION } from './health-records-import';

describe('HEALTH_RECORDS_RULES_VERSION (US-72, M1)', () => {
  it('is 4, the version build 18 of the iPhone app keeps, so no phone reads its results again on release', () => {
    expect(HEALTH_RECORDS_RULES_VERSION).toBe(4);
  });

  it('moves with the codes the import reads: a code added or dropped fails until the version is bumped', () => {
    expect({ version: HEALTH_RECORDS_RULES_VERSION, codes: Object.keys(HEALTH_RECORDS_LOINC).sort() }).toEqual({
      version: 4,
      codes: [
        '10835-7', '13457-7', '14646-4', '14647-2', '14682-9', '14927-8', '17856-6', '18262-6', '1884-6', '2085-9',
        '2089-1', '2093-3', '2160-0', '22748-8', '2276-4', '2571-8', '2857-1', '3016-3', '3043-7', '33914-3',
        '35200-5', '35217-9', '39469-2', '43583-4', '4548-4', '59261-8', '62238-1', '98979-8',
      ],
    });
  });
});
