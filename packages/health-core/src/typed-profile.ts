import { rangeFault, UNIT_DEFS } from './units';
import { feetInchesToCm } from './units-display';
import { asciiDigits } from './parseNumber';

const whole = (text: string): number | null => (/^\d+$/.test(asciiDigits(text)) ? Number(asciiDigits(text)) : null);

export function typedFeetInches(feet: string, inches: string): { feet: number; inches: number } | null {
  if (feet === '' && inches === '') return null;
  const f = feet === '' ? 0 : whole(feet);
  const i = inches === '' ? 0 : whole(inches);
  return f === null || i === null ? null : { feet: f, inches: i };
}

export function heightOffer(text: string) {
  const parts = asciiDigits(text.trim()).match(/^([3-9])[.,](\d{1,2})$/);
  if (!parts) return null;
  const feet = Number(parts[1]), inches = Number(parts[2]);
  if (inches > 11) return null;
  const cm = feetInchesToCm(feet, inches);
  if (rangeFault(UNIT_DEFS.height.validationRange.si, cm)) return null;
  return { question: `Did you mean ${feet} feet ${inches} ${inches === 1 ? 'inch' : 'inches'}?`, cm: String(Number(cm.toFixed(2))) };
}
