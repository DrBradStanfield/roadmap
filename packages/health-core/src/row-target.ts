import { type UnitSystem, elevatedWaistFromCm, isWaistToHeightElevated, waistToHeightRatio } from './units';
import { formatTargetLine } from './units-display';

// In the display unit, X is the first step graded elevated. A waist shown below X reads healthy.
export function healthyWaistBelow(heightCm: number, unit: UnitSystem): string {
  const elevated = (cm: number) => isWaistToHeightElevated(waistToHeightRatio(cm, heightCm));
  return formatTargetLine('waist', elevatedWaistFromCm(heightCm), unit, elevated);
}
