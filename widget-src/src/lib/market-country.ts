/**
 * US-61 AC5: the shopper's market country, from the tool root's `data-country`,
 * which the app block fills with Shopify's `localization.country.iso_code` (the
 * same signal /pages/my-supplements reads; `?country=US` forces it). Only a
 * two-letter code counts; anything else is no country. Never persisted: it is a
 * property of the page, not of the user. Read by `resolveMarketCountry` in
 * host-page.ts; same set/get pattern as assistant-config.ts.
 */
let marketCountry: string | null = null;

export function setMarketCountry(country: string | null): void {
  marketCountry = country;
}

export function getMarketCountry(): string | null {
  return marketCountry;
}

/** US-80 AC12: which store's posture the tool page has, from the root's `data-surface` (the shop metafield
 *  `health_roadmap.chat_surface`, as the site chat reads it): microvitamin.com's brand surface, else the doctor's. */
let pageSurface: 'doctor' | 'brand' = 'doctor';

export function setPageSurface(surface: 'doctor' | 'brand'): void {
  pageSurface = surface;
}

export function getPageSurface(): 'doctor' | 'brand' {
  return pageSurface;
}
