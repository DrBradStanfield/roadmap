import { afterEach, describe, expect, it } from 'vitest';
import { detectUnitSystem } from './units-locale';

// US-05 AC5a: the browser names a time zone the way Intl (CLDR) does, and for
// two US zones that is the older name: America/Indiana/Indianapolis is reported
// as America/Indianapolis and America/Kentucky/Louisville as America/Louisville.
// Those two names read as outside the US, so en-US there started in SI units.

/** The 29 US rows of tzdata's zone.tab (2026f), as tzdata names them. */
const US_ZONE_TAB = [
  'America/New_York', 'America/Detroit', 'America/Kentucky/Louisville', 'America/Kentucky/Monticello',
  'America/Indiana/Indianapolis', 'America/Indiana/Vincennes', 'America/Indiana/Winamac',
  'America/Indiana/Marengo', 'America/Indiana/Petersburg', 'America/Indiana/Vevay', 'America/Chicago',
  'America/Indiana/Tell_City', 'America/Indiana/Knox', 'America/Menominee', 'America/North_Dakota/Center',
  'America/North_Dakota/New_Salem', 'America/North_Dakota/Beulah', 'America/Denver', 'America/Boise',
  'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'America/Juneau', 'America/Sitka',
  'America/Metlakatla', 'America/Yakutat', 'America/Nome', 'America/Adak', 'Pacific/Honolulu',
];

/** The name Intl reports for a zone, as a browser set to it would. */
const intlName = (zone: string) => new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;

/** Rows whose Intl name is the tzdata name passed before the fix: controls. */
const rows = US_ZONE_TAB.map((zone) => [intlName(zone) === zone ? `control: ${zone}` : zone, zone]);

describe('US-05 AC5a — en-US in a US zone, as the browser names it, is conventional', () => {
  it.each(['America/Indianapolis', 'America/Louisville'])('en-US in %s is conventional', (zone) => {
    expect(detectUnitSystem('en-US', zone)).toBe('conventional');
  });

  it.each(rows)('%s, by the name Intl reports for it, is conventional', (_title, zone) => {
    expect(detectUnitSystem('en-US', intlName(zone))).toBe('conventional');
  });

  it('control: of the 29, Intl renames only Louisville and Indianapolis', () => {
    const renamed = US_ZONE_TAB.filter((zone) => intlName(zone) !== zone).map((zone) => [zone, intlName(zone)]);
    expect(renamed).toEqual([
      ['America/Kentucky/Louisville', 'America/Louisville'],
      ['America/Indiana/Indianapolis', 'America/Indianapolis'],
    ]);
  });

  describe('with no zone passed, as the web page calls it', () => {
    const before = process.env.TZ;
    afterEach(() => { process.env.TZ = before; });

    it.each(['America/Indiana/Indianapolis', 'America/Kentucky/Louisville'])(
      'a computer set to %s, en-US, is conventional', (zone) => {
        process.env.TZ = zone;
        expect(detectUnitSystem('en-US')).toBe('conventional');
      },
    );
  });

  it.each(['America/Toronto', 'America/Winnipeg', 'America/Mexico_City', 'Europe/London'])(
    'control: en-US in %s, outside the US, stays si', (zone) => {
      expect(detectUnitSystem('en-US', zone)).toBe('si');
    },
  );
});
