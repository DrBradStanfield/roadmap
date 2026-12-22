import { UNIT_DEFS, UnitSystem } from './units';
import { roundBoundInward } from './units-display';
import { FIELD_METRIC_MAP } from './mappings';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function convertErrorMessage(
  field: string,
  message: string,
  unitSystem: UnitSystem
): string {
  const metricType = FIELD_METRIC_MAP[field as keyof typeof FIELD_METRIC_MAP];
  if (!metricType) {
    return message;
  }

  const unitDef = UNIT_DEFS[metricType];
  if (!unitDef) {
    return message;
  }

  const siLabel = unitDef.label.si;
  const convLabel = unitDef.label[unitSystem];
  // The regex would match only "000 ng/mL" in "10,000 ng/mL".
  if (siLabel === convLabel) return message;
  const decimals = unitDef.decimalPlaces[unitSystem];
  const fromCanonical = unitDef.fromCanonical[unitSystem];

  const regex = new RegExp(`(\\d+\\.?\\d*)\\s*${escapeRegex(siLabel)}`, 'g');

  // Upper bounds must say "at most" or they round up and can promise a value the record refuses.
  return message.replace(regex, (_match, value, offset: number) => {
    const end = /at most\s*$/.test(message.slice(0, offset)) ? 'max' : 'min';
    return `${roundBoundInward(fromCanonical(parseFloat(value)), decimals, end).toFixed(decimals)} ${convLabel}`;
  });
}

export function convertValidationErrorsToUnits(
  errors: Record<string, string>,
  unitSystem: UnitSystem
): Record<string, string> {
  if (unitSystem === 'si') {
    return errors;
  }

  const converted: Record<string, string> = {};

  for (const [field, message] of Object.entries(errors)) {
    converted[field] = convertErrorMessage(field, message, unitSystem);
  }

  return converted;
}
