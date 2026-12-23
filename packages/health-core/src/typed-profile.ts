import { asciiDigits } from './parseNumber';

const whole = (text: string): number | null => (/^\d+$/.test(asciiDigits(text)) ? Number(asciiDigits(text)) : null);

export function typedFeetInches(feet: string, inches: string): { feet: number; inches: number } | null {
  if (feet === '' && inches === '') return null;
  const f = feet === '' ? 0 : whole(feet);
  const i = inches === '' ? 0 : whole(inches);
  return f === null || i === null ? null : { feet: f, inches: i };
}
