import { UNIT_DEFS, UnitSystem } from './units';
import { roundBoundInward } from './units-display';
import { FIELD_METRIC_MAP } from './mappings';

// ---------------------------------------------------------------------------
// Unit-aware error message conversion
// ---------------------------------------------------------------------------

/**
 * Escape special regex characters in a string.
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Convert a single validation error message from SI units to the user's display units.
 */
function convertErrorMessage(
  field: string,
  message: string,
  unitSystem: UnitSystem
): string {
  // Get the metric type for this field
  const metricType = FIELD_METRIC_MAP[field as keyof typeof FIELD_METRIC_MAP];
  if (!metricType) {
    return message; // Field not mapped, return as-is
  }

  const unitDef = UNIT_DEFS[metricType];
  if (!unitDef) {
    return message; // No unit definition, return as-is
  }

  const siLabel = unitDef.label.si;
  const convLabel = unitDef.label[unitSystem];
  // One unit in both systems (mmHg, PSA's ng/mL): nothing to convert, and the
  // number regex would split "10,000 ng/mL" at its comma.
  if (siLabel === convLabel) return message;
  const decimals = unitDef.decimalPlaces[unitSystem];
  const fromCanonical = unitDef.fromCanonical[unitSystem];

  // Pattern: "Value must be at least X unit" or "Value must be at most X unit"
  // Match numbers followed by the SI unit label
  const regex = new RegExp(`(\\d+\\.?\\d*)\\s*${escapeRegex(siLabel)}`, 'g');

  // Rounded inward, so the number shown is one the field accepts and every
  // value past it is refused: "at most 499 mg/dL" of LDL let 499 through the
  // message and not the record (US-35 AC17).
  return message.replace(regex, (_match, value, offset: number) => {
    const end = /at most\s*$/.test(message.slice(0, offset)) ? 'max' : 'min';
    return `${roundBoundInward(fromCanonical(parseFloat(value)), decimals, end).toFixed(decimals)} ${convLabel}`;
  });
}

/**
 * Convert validation error messages from SI units to the user's display units.
 *
 * When the user is in US (conventional) mode, error messages like
 * "Weight must be at least 20 kg" will be converted to
 * "Weight must be at least 45 lbs" (20 kg is 44.09 lbs, rounded inward).
 *
 * @param errors - Record of field names to error messages
 * @param unitSystem - The user's current unit system ('si' or 'conventional')
 * @returns Record with error messages converted to the appropriate units
 */
export function convertValidationErrorsToUnits(
  errors: Record<string, string>,
  unitSystem: UnitSystem
): Record<string, string> {
  if (unitSystem === 'si') {
    return errors; // No conversion needed for SI units
  }

  const converted: Record<string, string> = {};

  for (const [field, message] of Object.entries(errors)) {
    converted[field] = convertErrorMessage(field, message, unitSystem);
  }

  return converted;
}
