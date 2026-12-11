/**
 * US-62 AC54: where the onboarding's weight and birth year sit (US-62 AC13), as
 * one named state the form moves on each render. A weight typed beside the
 * height stays there for the panel's life, so the whole form opening, or the
 * weight cleared to retype, never moves the field being typed in. The birth
 * year's field, once shown, stays while the birth question does.
 */

/** `apart`: not beside the height (the vitals hold it). `beside`: asked beside
 *  the height, untyped. `typed`: a weight was there while it sat beside the
 *  height; `beside` says whether About you shows it now (not while it sits low). */
export type WeightPlace = { phase: 'apart' } | { phase: 'beside' } | { phase: 'typed'; beside: boolean };
export type YearPlace = { phase: 'hidden' } | { phase: 'shown' };
export interface FormPlaces { weight: WeightPlace; year: YearPlace }

/** What one render of the form knows. */
export interface FormRender {
  aboutYouLow: boolean;
  fullForm: boolean;
  /** The birth question shows. */
  birthShown: boolean;
  /** A weight is in the form's values. */
  weightGiven: boolean;
  /** A birth month or year is in the form's values. */
  birthGiven: boolean;
}

export const FORM_PLACES_START: FormPlaces = { weight: { phase: 'apart' }, year: { phase: 'hidden' } };

export function transition(places: FormPlaces, render: FormRender): FormPlaces {
  // A weight counts as typed only if the render before showed it beside the height.
  const typed = places.weight.phase === 'typed' || (places.weight.phase === 'beside' && render.weightGiven);
  const weight: WeightPlace = typed ? { phase: 'typed', beside: !render.aboutYouLow }
    : !render.aboutYouLow && !render.fullForm ? { phase: 'beside' } : { phase: 'apart' };
  // The question going (an erase) starts the year again.
  const year: YearPlace = render.birthShown && (places.year.phase === 'shown' || render.birthGiven) ? { phase: 'shown' } : { phase: 'hidden' };
  return { weight, year };
}

/** The weight sits beside the height in About you this render. */
export const weightBesideHeight = ({ weight }: FormPlaces) => weight.phase === 'beside' || (weight.phase === 'typed' && weight.beside);
