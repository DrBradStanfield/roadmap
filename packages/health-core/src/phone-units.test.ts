import { describe, expect, it } from 'vitest';
import { phoneUnitSystem } from './phone-units';
import { detectUnitSystem } from './units-locale';

// US-05 AC8: the phone's starting units, the web's rule with the measurement system as an input.
// Each row: [BCP 47 tag as the iPhone sends it, time zone, measurement system, the region's own
// one (as Foundation gives them), the phone's answer today, the web's region rule alone].
const ROWS: Array<[string, string, string, string, 'si' | 'conventional', 'si' | 'conventional']> = [
  ['en-US', 'America/New_York', 'ussystem', 'ussystem', 'conventional', 'conventional'],
  ['en-US', 'Pacific/Auckland', 'ussystem', 'ussystem', 'conventional', 'si'],
  ['en-GB', 'Europe/London', 'uksystem', 'uksystem', 'si', 'si'],
  ['en', 'America/New_York', 'ussystem', 'ussystem', 'conventional', 'si'],
  ['es-419', 'America/Mexico_City', 'metric', 'metric', 'si', 'si'],
  ['zh-Hant-TW', 'Asia/Taipei', 'metric', 'metric', 'si', 'si'],
  ['sr-Latn-RS', 'Europe/Belgrade', 'metric', 'metric', 'si', 'si'],
  ['en-GB-u-rg-uszzzz', 'America/Denver', 'ussystem', 'ussystem', 'conventional', 'conventional'],
  ['en-GB-u-rg-uszzzz', 'Europe/London', 'ussystem', 'ussystem', 'conventional', 'si'],
  ['en-US-u-va-posix', 'America/Chicago', 'ussystem', 'ussystem', 'conventional', 'conventional'],
  ['fr-CA', 'America/Toronto', 'metric', 'metric', 'si', 'si'],
  ['en-LR', 'Africa/Monrovia', 'ussystem', 'ussystem', 'conventional', 'conventional'],
  ['my-MM', 'Asia/Yangon', 'uksystem', 'uksystem', 'conventional', 'conventional'],
  ['en-US-u-ms-metric', 'America/New_York', 'metric', 'ussystem', 'si', 'conventional'],
  ['en-GB-u-ms-ussystem', 'Europe/London', 'ussystem', 'uksystem', 'conventional', 'si'],
];

describe('phoneUnitSystem (US-05 AC8)', () => {
  it("gives today's iPhone answer for every row", () => {
    for (const [tag, zone, ms, region, phone] of ROWS) expect(phoneUnitSystem(tag, zone, ms, region), `${tag} ${zone}`).toBe(phone);
  });

  it('differs from the web region rule alone in exactly five rows, an open question for the owner', () => {
    expect(ROWS.filter(([tag, zone, , , phone, web]) => {
      expect(detectUnitSystem(tag, zone), `${tag} ${zone}`).toBe(web);
      return phone !== web;
    }).map(([tag, zone]) => `${tag} ${zone}`)).toEqual([
      'en-US Pacific/Auckland', 'en America/New_York', 'en-GB-u-rg-uszzzz Europe/London',
      'en-US-u-ms-metric America/New_York', 'en-GB-u-ms-ussystem Europe/London',
    ]);
  });

  it('with no measurement system, it is the web rule', () => {
    expect(phoneUnitSystem('en-US', 'Pacific/Auckland')).toBe('si');
    expect(phoneUnitSystem('en-US', 'America/Chicago')).toBe('conventional');
    expect(phoneUnitSystem('my-MM', 'Asia/Yangon', '', '')).toBe('conventional');
  });
});
