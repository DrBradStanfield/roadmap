import type { UnitSystem } from './units';

// ---------------------------------------------------------------------------
// Locale detection
// ---------------------------------------------------------------------------

/** Countries that use conventional (US) units: US, Liberia, Myanmar, and the
 *  US territories (Puerto Rico, US Virgin Islands, Guam, Northern Mariana
 *  Islands, American Samoa), whose labs print US units (US-05 AC5). */
const CONVENTIONAL_COUNTRIES = new Set(['US', 'LR', 'MM', 'PR', 'VI', 'GU', 'MP', 'AS']);

/** IANA time zones of the US and its territories, plus the older names Intl reports for two (US-05 AC5a). */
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

/**
 * Detect the preferred unit system from the browser locale.
 * Falls back to 'si' if detection fails.
 *
 * For en-US locales, cross-checks the browser timezone: many non-US users
 * configure their browser to US English. If the timezone is clearly outside
 * the US (e.g. Pacific/Auckland), defaults to SI.
 *
 * Works in both browser (navigator.language) and server (defaults to 'si').
 */
export function detectUnitSystem(locale?: string, timezone?: string): UnitSystem {
  const lang = locale ?? (typeof navigator !== 'undefined' ? navigator.language : undefined);
  if (!lang) return 'si';

  // The region subtag ("en-US", "zh-Hant-TW", "en-US-u-hc-h23"), or an iPhone's region override ("-u-rg-nzzzzz"), US-05 AC7.
  const country = (/-u(?:-\w+)*?-rg-([a-z]{2})zzzz\b/i.exec(lang) ?? /^[a-z]{2,3}(?:-[a-z]{4})?-([a-z]{2}|\d{3})\b/i.exec(lang))?.[1].toUpperCase() ?? null;

  if (country && CONVENTIONAL_COUNTRIES.has(country)) {
    // Cross-check timezone for en-US: many non-US users use US English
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
