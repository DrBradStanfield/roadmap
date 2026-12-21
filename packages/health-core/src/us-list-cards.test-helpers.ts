// US-80: every card the US supplement list opens (a generic row's card, a product's "What's inside, and why" rows), in
// the text it shows beside a named product. The guards that read shipped card text read these, as they read the plan's.
import type { HealthResults, Suggestion } from './types';
import { productSupplementMenu, type UsProductMedium } from './us-products';

export function usListCards(suggestions: readonly Suggestion[], results: Pick<HealthResults, 'age' | 'knownMinor'>, medium: UsProductMedium = 'web'): Suggestion[] {
  const menu = productSupplementMenu(suggestions, { results, market: 'US', posture: 'doctor', medium, drinkWarning: { eGFR: undefined, potassiumMedicine: false } });
  const rows = menu ? [...menu.rows, ...menu.group?.rows ?? []] : [];
  return rows.flatMap((row) => [row.card, ...row.product?.inside.map((inside) => inside.card) ?? []]).filter((card): card is Suggestion => card !== null);
}
