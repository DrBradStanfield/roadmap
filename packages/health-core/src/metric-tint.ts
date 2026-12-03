// Each metric's line colour, light mode (US-25 AC42): one list for the web's rows and value
// pages (widget-src/src/components/MyDataRows.tsx) and the iPhone's chart palette
// (ios/HealthRoadmap/MyData/MetricChart.swift, its light values; the phone keeps its own dark
// ones). The phone's copy is pinned by __fixtures__/shared-constants.json.

/** A metric's colour; `diastolic_bp` is blood pressure's second line. */
export const METRIC_TINT: Readonly<Record<string, string>> = {
  weight: '#AF52DE', waist: '#5856D6', blood_pressure: '#FF3B30', hba1c: '#D07A00', ldl: '#007AFF',
  apob: '#2E9ED2', total_cholesterol: '#2A9BB0', hdl: '#2CA84B', triglycerides: '#B28F00',
  creatinine: '#A2845E', lpa: '#B2598C', diastolic_bp: '#D37A70',
};

/** The one slate every other lab test shares (the phone's PSA colour). */
export const LAB_TINT = '#6680A6';
