/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" on local-first builds (Pages and Shopify v2), undefined otherwise. */
  readonly VITE_LOCAL_FIRST?: string;
  /** "true" only on Shopify v2. Gates features that need the app proxy. */
  readonly VITE_SHOPIFY_SURFACE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
