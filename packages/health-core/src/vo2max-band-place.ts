/**
 * Placing a VO2 max in its bands and the legend's words (US-56 AC8, AC16): the rule the iPhone's
 * Vo2MaxBands.swift keeps beside the bands the engine sends (vo2MaxBandsFor). Written once here so a
 * native client replays one table (`__fixtures__/vo2max-band-cases.json`, vo2max-band-cases.test.ts)
 * instead of keeping its own copy unchecked. Display only: no cut-point, band or word lives here.
 * Read by the table only, until an engine field serves it (the engine sends the bands alone today,
 * ios/engine/my-data.ts `vo2Bands`); each function is pure over the row that field sends.
 */
import type { Vo2MaxBand, Vo2MaxBandsRow } from './vo2max-bands';

/**
 * A value to one decimal, a half on the tenths going to the even tenth (Swift's `.toNearestOrEven`):
 * what the page shows, plots and places in a band, so a reading never shows on one side of a
 * cut-point and is placed on the other.
 */
export function vo2MaxShown(value: number): number {
  const tenths = value * 10;
  const floor = Math.floor(tenths);
  const rest = tenths - floor;
  const rounded = rest > 0.5 || (rest === 0.5 && floor % 2 !== 0) ? floor + 1 : floor;
  return rounded / 10;
}

/** The value as the page prints it: the shown value with one decimal, "33.0". */
export function vo2MaxText(value: number): string {
  return vo2MaxShown(value).toFixed(1);
}

/** The first band the shown value is below the top of; High has no top. */
export function vo2MaxBandOf(row: Pick<Vo2MaxBandsRow, 'bands'>, value: number): Vo2MaxBand | null {
  const shown = vo2MaxShown(value);
  return row.bands.find((b) => b.below === null || shown < b.below) ?? null;
}

/** "women aged 40 to 49", as the legend's heading ends. */
export function vo2MaxBandsTitle(row: Pick<Vo2MaxBandsRow, 'sex' | 'fromAge' | 'toAge'>): string {
  return `${row.sex === 'male' ? 'men' : 'women'} aged ${row.fromAge} to ${row.toAge}`;
}

/** The legend's range, in the values the page shows: "Below 19.7", "19.7 to 25.6", "33.0 and above". */
export function vo2MaxBandRange(band: Vo2MaxBand): string {
  if (band.from === null) return band.below === null ? '' : `Below ${vo2MaxText(band.below)}`;
  return band.below === null ? `${vo2MaxText(band.from)} and above` : `${vo2MaxText(band.from)} to ${vo2MaxText(band.below - 0.1)}`;
}

/** What VoiceOver says for a band: "Above Average, 25.7 to 32.9 millilitres per kilogram per minute"; "Low, below 19.7 …". */
export function vo2MaxBandSpoken(band: Vo2MaxBand): string {
  const range = band.from === null ? `below ${band.below === null ? '' : vo2MaxText(band.below)}` : vo2MaxBandRange(band);
  return `${band.label}, ${range} millilitres per kilogram per minute`;
}
