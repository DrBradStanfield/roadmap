// US-05 AC8: the iPhone reads a new record's starting units from health-core's phoneUnitSystem
// through this optional door, never a Swift copy.
import { describe, expect, it } from 'vitest';
import { phoneUnitSystem as rule } from '../../packages/health-core/src/phone-units';
import { phoneUnitSystem as door } from './entry';

describe('phoneUnitSystem door (US-05 AC8)', () => {
  it("answers health-core's word as one bare word", () => {
    const cases: Array<[string, string, string, string, string]> = [
      ['en-US', 'Pacific/Auckland', 'ussystem', 'ussystem', 'conventional'],
      ['en-US-u-ms-metric', 'America/New_York', 'metric', 'ussystem', 'si'],
      ['en-NZ', 'Pacific/Auckland', 'metric', 'metric', 'si'],
      ['es-PR', 'America/Puerto_Rico', 'metric', 'metric', 'conventional'],
    ];
    for (const [tag, zone, ms, region, word] of cases) {
      expect(door(tag, zone, ms, region), tag).toBe(word);
      expect(door(tag, zone, ms, region), tag).toBe(rule(tag, zone, ms, region));
    }
  });

  it('refuses a call that is not four texts', () => {
    expect(() => (door as unknown as (...a: unknown[]) => string)('en-US', 'America/New_York', 'ussystem')).toThrow('regionMeasurement is not the contract');
  });
});
