import { describe, expect, it } from 'vitest';
import { detectUnitSystem } from './units-locale';

// US-05 AC7 (lead I-9): the region is the locale's region subtag, wherever it sits. The
// last hyphen part was read before, so a keyword (24-hour time adds "-u-hc-h23") or a
// script ("zh-Hant-TW") hid it. The iPhone now passes its full BCP 47 tag, so its own
// region override ("-u-rg-nzzzzz", Settings' Region over the language's) counts too.
describe('US-05 AC7: the region is read from its subtag', () => {
  it('a US locale with a keyword after its region is still the US', () => {
    expect(detectUnitSystem('en-US-u-hc-h23', 'America/Chicago')).toBe('conventional');
    expect(detectUnitSystem('en-US-u-hc-h23-ca-gregory', 'America/New_York')).toBe('conventional');
    expect(detectUnitSystem('es-US-u-hc-h12', 'America/Los_Angeles')).toBe('conventional');
  });

  it('a script before the region is skipped', () => {
    expect(detectUnitSystem('zh-Hant-US', 'America/New_York')).toBe('conventional');
    expect(detectUnitSystem('sr-Latn-RS', 'Europe/Belgrade')).toBe('si');
  });

  it('a region override is the region', () => {
    expect(detectUnitSystem('en-GB-u-rg-uszzzz', 'America/Denver')).toBe('conventional');
    expect(detectUnitSystem('en-US-u-rg-nzzzzz', 'America/Denver')).toBe('si');
  });

  it('what read before reads the same', () => {
    expect(detectUnitSystem('en-US', 'America/Chicago')).toBe('conventional');
    expect(detectUnitSystem('en-us', 'America/Chicago')).toBe('conventional');
    expect(detectUnitSystem('en-US', 'Pacific/Auckland')).toBe('si');
    expect(detectUnitSystem('en-NZ', 'Pacific/Auckland')).toBe('si');
    expect(detectUnitSystem('en', 'America/Chicago')).toBe('si');
    expect(detectUnitSystem('es-419', 'America/Mexico_City')).toBe('si');
    expect(detectUnitSystem('my-MM', 'Asia/Yangon')).toBe('conventional');
  });

  it('known limit: a language-extension subtag hides the region', () => {
    expect(detectUnitSystem('zh-cmn-Hans-US', 'America/New_York')).toBe('si');
  });
});
