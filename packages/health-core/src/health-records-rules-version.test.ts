// US-72, lead M1: the lab results rules version the iPhone reads from the engine. A change to the
// codes the import reads fails here: bump HEALTH_RECORDS_RULES_VERSION with it (so phones read
// every result again), then update both lines below together.
import { describe, expect, it } from 'vitest';
import { HEALTH_RECORDS_LOINC, HEALTH_RECORDS_RULES_VERSION } from './health-records-import';

describe('HEALTH_RECORDS_RULES_VERSION (US-72, M1)', () => {
  it('is 4, the version build 18 of the iPhone app keeps, so no phone reads its results again on release', () => {
    expect(HEALTH_RECORDS_RULES_VERSION).toBe(4);
  });

  it('moves with the codes the import reads: a code added, dropped or pointed at another test fails until the version is bumped', () => {
    expect({ version: HEALTH_RECORDS_RULES_VERSION, codes: HEALTH_RECORDS_LOINC }).toEqual({
      version: 4,
      codes: {
        '10835-7': 'lpa', '13457-7': 'ldl', '14646-4': 'hdl', '14647-2': 'total_cholesterol', '14682-9': 'creatinine',
        '14927-8': 'triglycerides', '17856-6': 'hba1c', '18262-6': 'ldl', '1884-6': 'apob', '2085-9': 'hdl',
        '2089-1': 'ldl', '2093-3': 'total_cholesterol', '2160-0': 'creatinine', '22748-8': 'ldl', '2276-4': 'ferritin',
        '2571-8': 'triglycerides', '2857-1': 'psa', '3016-3': 'tsh', '3043-7': 'triglycerides', '33914-3': 'egfr',
        '35200-5': 'total_cholesterol', '35217-9': 'triglycerides', '39469-2': 'ldl', '43583-4': 'lpa', '4548-4': 'hba1c',
        '59261-8': 'hba1c', '62238-1': 'egfr', '98979-8': 'egfr',
      },
    });
  });
});
