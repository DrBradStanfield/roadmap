// US-02 AC11 (the web's height boxes) and US-54 AC6 (the iPhone's onboarding): a US height typed in feet and inches,
// stated once and pinned by __fixtures__/typed-profile-cases.json. Empty inches are 0 ("5 ft" is a height), and an empty
// feet box beside typed inches is 0 feet. The web's HeightField.tsx (`typedHeightCm`) calls it; the iPhone's twin is
// TypedAnswer.feetInches, replayed against the table by TypedAnswerTableTests.swift.
import { asciiDigits } from './parseNumber';

const whole = (text: string): number | null => (/^\d+$/.test(asciiDigits(text)) ? Number(asciiDigits(text)) : null);

/** Feet and inches as typed, or null while both boxes are empty or either holds no whole number. Digits are read as
 *  ASCII (US-25 AC39). Pure. */
export function typedFeetInches(feet: string, inches: string): { feet: number; inches: number } | null {
  if (feet === '' && inches === '') return null;
  const f = feet === '' ? 0 : whole(feet);
  const i = inches === '' ? 0 : whole(inches);
  return f === null || i === null ? null : { feet: f, inches: i };
}
