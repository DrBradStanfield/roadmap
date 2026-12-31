// `diastolic_bp` is blood pressure's second line. The web draws the light ones alone.
export const METRIC_TINT: Readonly<Record<string, string>> = {
  weight: '#AF52DE', waist: '#5856D6', blood_pressure: '#FF3B30', hba1c: '#D07A00', ldl: '#007AFF',
  apob: '#2E9ED2', total_cholesterol: '#2A9BB0', hdl: '#2CA84B', triglycerides: '#B28F00',
  creatinine: '#A2845E', lpa: '#B2598C', diastolic_bp: '#D37A70',
};

export const METRIC_TINT_DARK: typeof METRIC_TINT = {
  weight: '#BE88DA', waist: '#8684CF', blood_pressure: '#E6817B', hba1c: '#E6B261', ldl: '#61A3E6',
  apob: '#92CDE6', total_cholesterol: '#73BDCA', hdl: '#65BC7B', triglycerides: '#E6CF61',
  creatinine: '#9B8B76', lpa: '#A0708C', diastolic_bp: '#DAA39C',
};

export const LAB_TINT = '#6680A6';
export const LAB_TINT_DARK = '#738195';

/** A medicine change on a chart. */
export const MARKER_TINT = { light: '#6366F1', dark: '#818CF8' };
