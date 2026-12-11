// US-54 AC6 (the iPhone's onboarding) and US-02 AC11 (the web's height boxes): a typed height or weight read in the units
// it was typed in, and the number saved in the record's units, stated once and pinned by
// __fixtures__/typed-profile-cases.json. A US height is feet and inches; empty inches are 0 ("5 ft" is a height), and an
// empty feet box beside typed inches is 0 feet, as the web's boxes read them (`typedHeightCm`). A pin only: no client
// reads this file yet; the iPhone's twin is TypedAnswer (feetInches, value, saved), replayed by TypedAnswerTableTests.swift.
import { asciiDigits, parseLocalisedNumber } from './parseNumber';
import { fromCanonicalValue, toCanonicalValue, type UnitSystem } from './units';

/** What a height or weight box holds: the units it was typed in (`us`), the cm or weight text, a US height's two boxes. */
export interface TypedProfileEntry { metric: 'height' | 'weight'; us: boolean; text: string; feet: string; inches: string }

export interface TypedProfileValue {
  /** A US height as typed, null until it reads, or for any other box. */
  feetInches: { feet: number; inches: number } | null;
  /** The box's number in its own units (a US height in inches), null until it reads as one. */
  value: number | null;
  /** That number in `recordUnits`, by health-core's factors; null with `value`. */
  saved: number | null;
}

const whole = (text: string): number | null => (/^\d+$/.test(asciiDigits(text)) ? Number(asciiDigits(text)) : null);

/** A typed height or weight, read and saved in `recordUnits`. Digits are read as ASCII (US-25 AC39). Pure. */
export function typedProfileValue(entry: TypedProfileEntry, recordUnits: UnitSystem): TypedProfileValue {
  const from: UnitSystem = entry.us ? 'conventional' : 'si';
  let feetInches: TypedProfileValue['feetInches'] = null;
  let value: number | null;
  if (entry.metric === 'height' && entry.us) {
    const feet = entry.feet === '' && entry.inches !== '' ? 0 : whole(entry.feet);
    const inches = entry.inches === '' ? 0 : whole(entry.inches);
    feetInches = feet === null || inches === null || (entry.feet === '' && entry.inches === '') ? null : { feet, inches };
    value = feetInches && feetInches.feet * 12 + feetInches.inches;
  } else {
    value = parseLocalisedNumber(entry.text) ?? null;
  }
  const saved = value === null ? null : from === recordUnits ? value : fromCanonicalValue(entry.metric, toCanonicalValue(entry.metric, value, from), recordUnits);
  return { feetInches, value, saved };
}
