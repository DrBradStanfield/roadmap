// Shopify fills data-country from localization.country.iso_code. Only two letters count.
// Never persist the market country. It belongs to the page.
let marketCountry: string | null = null;

export function setMarketCountry(country: string | null): void {
  marketCountry = country;
}

export function getMarketCountry(): string | null {
  return marketCountry;
}

// Shopify's health_roadmap.chat_surface sets data-surface for MicroVitamin's
// brand or the doctor's store. The default is the doctor's.
let pageSurface: 'doctor' | 'brand' = 'doctor';

export function setPageSurface(surface: 'doctor' | 'brand'): void {
  pageSurface = surface;
}

export function getPageSurface(): 'doctor' | 'brand' {
  return pageSurface;
}
