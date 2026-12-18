// Each colour in light, dark, increased light and increased dark order: the web draws light (or increased light), the iPhone all four.
function ink(light: string, dark: string, strongLight = light, strongDark = dark) {
  return { light, dark, strongLight, strongDark };
}
export const palette = {
  groundTop: ink('#E6F2EC', '#172620'),
  groundBottom: ink('#F5F6F5', '#1C1C1E'),
  body: ink('#F3E7DC', '#5E5047'),
  bodySide: ink('#E6D3C3', '#4B3F37'),
  edge: ink('#C4A792', '#85715F', '#8C6E58', '#B39C8B'),
  arm: ink('#DCC5B3', '#3F352E'),
  landmark: ink('#B0927C', '#9C8676', '#7A5E4A', '#C9B4A3'),
  tape: ink('#0B7A55', '#33D18F'),
  tapeLight: ink('#2E9E74', '#52D49C'),
  tapeDark: ink('#06492F', '#1C7A53'),
  tick: ink('#FFFFFF', '#0E2A1D'),
  tab: ink('#3A3A3C', '#D1D1D6'),
  marker: ink('#0B7A55', '#33D18F'),
  rule: ink('#8E8E93', '#8E8E93', '#3A3A3C', '#D1D1D6'),
  object: ink('#DCD8D3', '#3A3A3C'),
  objectEdge: ink('#A9A39C', '#636366', '#636366', '#AEAEB2'),
  screen: ink('#2C2C2E', '#111113'),
};
export type Ink = keyof typeof palette;
export const contrastWeight = 1.4;
export const minimumStroke = 1;
/** The miter limit of a stroke without round set (scene.ts, the paint rules). */
export const miterLimit = 4;
