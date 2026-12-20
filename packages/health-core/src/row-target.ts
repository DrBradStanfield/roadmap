import { type UnitSystem, elevatedWaistFromCm, isWaistToHeightElevated, waistToHeightRatio } from './units';
import { formatTargetLine } from './units-display';

/** The waist target's number, in the display unit: the first waist, at the
 *  unit's display step, that the plan grades elevated at this height. A waist
 *  shown below "<X" reads healthy, and X itself elevated (US-06 AC5). */
export function healthyWaistBelow(heightCm: number, unit: UnitSystem): string {
  const elevated = (cm: number) => isWaistToHeightElevated(waistToHeightRatio(cm, heightCm));
  return formatTargetLine('waist', elevatedWaistFromCm(heightCm), unit, elevated);
}
