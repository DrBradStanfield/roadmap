// `apart` is in vitals. `beside` is beside height before typing.
// `typed` survives clearing the weight. Its `beside` flag is false while About you sits low.
export type WeightPlace = { phase: 'apart' } | { phase: 'beside' } | { phase: 'typed'; beside: boolean };
export type YearPlace = { phase: 'hidden' } | { phase: 'shown' };
export interface FormPlaces { weight: WeightPlace; year: YearPlace }

export interface FormRender {
  aboutYouLow: boolean;
  fullForm: boolean;
  // The birth question is visible.
  birthShown: boolean;
  weightGiven: boolean;
  /** True if birth month or year is in the form values. */
  birthGiven: boolean;
}

export const FORM_PLACES_START: FormPlaces = { weight: { phase: 'apart' }, year: { phase: 'hidden' } };

// `typed` depends on where the weight appeared on the previous render.
export function transition(places: FormPlaces, render: FormRender): FormPlaces {
  const typed = places.weight.phase === 'typed' || (places.weight.phase === 'beside' && render.weightGiven);
  const weight: WeightPlace = typed ? { phase: 'typed', beside: !render.aboutYouLow }
    : !render.aboutYouLow && !render.fullForm ? { phase: 'beside' } : { phase: 'apart' };
  const year: YearPlace = render.birthShown && (places.year.phase === 'shown' || render.birthGiven) ? { phase: 'shown' } : { phase: 'hidden' };
  return { weight, year };
}

export const weightBesideHeight = ({ weight }: FormPlaces) => weight.phase === 'beside' || (weight.phase === 'typed' && weight.beside);
