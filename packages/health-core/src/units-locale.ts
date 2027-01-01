import type { UnitSystem } from './units';


const CONVENTIONAL_COUNTRIES = new Set(['US', 'LR', 'MM', 'PR', 'VI', 'GU', 'MP', 'AS']);

// Includes the older names Intl reports for Indianapolis and Louisville.
const US_TIMEZONES = new Set([
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Anchorage', 'America/Phoenix', 'America/Adak', 'America/Detroit',
  'America/Boise', 'America/Juneau', 'America/Sitka', 'America/Yakutat',
  'America/Nome', 'America/Menominee', 'America/Metlakatla',
  'Pacific/Honolulu', 'America/Indianapolis', 'America/Louisville',
  'America/Puerto_Rico', 'America/St_Thomas', 'Pacific/Guam', 'Pacific/Saipan', 'Pacific/Pago_Pago',
]);

function isUSTimezone(tz: string): boolean {
  return US_TIMEZONES.has(tz)
    || tz.startsWith('America/Indiana/')
    || tz.startsWith('America/Kentucky/')
    || tz.startsWith('America/North_Dakota/');
}

export function detectUnitSystem(locale?: string, timezone?: string): UnitSystem {
  const lang = locale ?? (typeof navigator !== 'undefined' ? navigator.language : undefined);
  if (!lang) return 'si';

  // An iPhone's region override ("-u-rg-nzzzzz") takes precedence over the region subtag.
  const country = (/-u(?:-\w+)*?-rg-([a-z]{2})zzzz\b/i.exec(lang) ?? /^[a-z]{2,3}(?:-[a-z]{4})?-([a-z]{2}|\d{3})\b/i.exec(lang))?.[1]?.toUpperCase() ?? null;

  if (country && CONVENTIONAL_COUNTRIES.has(country)) {
    // Many non-US users configure their browser to US English.
    if (country === 'US') {
      const tz = timezone ?? (typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : undefined);
      if (tz && !isUSTimezone(tz)) {
        return 'si';
      }
    }
    return 'conventional';
  }

  return 'si';
}
