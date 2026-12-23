import { vo2MaxDisplay } from './apple-health-display';
import type { Vo2MaxBand, Vo2MaxBandsRow } from './vo2max-bands';

// Match Swift's ties-to-even rounding to one decimal in mL/kg/min.
// Display, plot and classify the same rounded value so it stays in the same band.
export function vo2MaxShown(value: number): number {
  const tenths = value * 10;
  const floor = Math.floor(tenths);
  const rest = tenths - floor;
  const rounded = rest > 0.5 || (rest === 0.5 && floor % 2 !== 0) ? floor + 1 : floor;
  return rounded / 10;
}

export function vo2MaxText(value: number): string {
  return vo2MaxShown(value).toFixed(vo2MaxDisplay.decimals);
}

// Supply bands in ascending order with the unbounded band last.
export function vo2MaxBandOf(row: Pick<Vo2MaxBandsRow, 'bands'>, value: number): Vo2MaxBand | null {
  const shown = vo2MaxShown(value);
  return row.bands.find((b) => b.below === null || shown < b.below) ?? null;
}

export type Vo2MaxBandPosition = { index: number; fraction: number; count: number; label: string };

export function vo2MaxBandPosition(row: Pick<Vo2MaxBandsRow, 'bands'>, value: number): Vo2MaxBandPosition | null {
  const { bands } = row;
  const band = vo2MaxBandOf(row, value);
  if (!band) return null;
  const index = bands.indexOf(band);
  const span = band.from === null ? bands[index + 1] : band.below === null ? bands[index - 1] : band;
  if (span?.from == null || span.below === null || span.below <= span.from) return null;
  const width = span.below - span.from;
  const bottom = band.from ?? span.from - width;
  const fraction = Math.min(1, Math.max(0, (vo2MaxShown(value) - bottom) / width));
  return { index, fraction, count: bands.length, label: band.label };
}

export function vo2MaxBandsTitle(row: Pick<Vo2MaxBandsRow, 'sex' | 'fromAge' | 'toAge'>): string {
  return `${row.sex === 'male' ? 'men' : 'women'} aged ${row.fromAge} to ${row.toAge}`;
}

export function vo2MaxBandRange(band: Vo2MaxBand): string {
  if (band.from === null) return band.below === null ? '' : `Below ${vo2MaxText(band.below)}`;
  return band.below === null ? `${vo2MaxText(band.from)} and above` : `${vo2MaxText(band.from)} to ${vo2MaxText(band.below - 0.1)}`;
}

export function vo2MaxBandSpoken(band: Vo2MaxBand): string {
  const range = band.from === null ? `below ${band.below === null ? '' : vo2MaxText(band.below)}` : vo2MaxBandRange(band);
  return `${band.label}, ${range} ${vo2MaxDisplay.spokenUnit}`;
}
