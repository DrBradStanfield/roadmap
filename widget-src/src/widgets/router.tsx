import type { ComponentType } from 'react';
import { BloodPressureWidget } from './BloodPressure';
import { WaistToHeightWidget, type WidgetProps } from './WaistToHeight';

const WIDGETS: Record<string, ComponentType<WidgetProps>> = {
  'waist-to-height': WaistToHeightWidget,
  'blood-pressure': BloodPressureWidget,
};

// A block names its topic in `data-widget`.
export function widgetFor(name: string | undefined): ComponentType<WidgetProps> | null {
  return name !== undefined && Object.prototype.hasOwnProperty.call(WIDGETS, name) ? WIDGETS[name] : null;
}
