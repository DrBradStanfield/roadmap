// The US field read mg/L at 0.24 nmol/L per mg/L. An mg/dL number entered there was stored 10x low.
// A tab left open after the fix could still write a mislabelled row outside this check.
// An older Shopify tab could still store the typed number times 2.4. That reads 10x high here.
const MISLABELLED_FROM = Date.parse('2026-09-07T03:53:45Z');
const LPA_FIX_LIVE = '2026-10-13T02:30:00Z';
// Connector, CLI and chat prefill also stored correct rows under these sources.
// Never auto-migrate. Ask about each matching row by number and unit.
const TYPED_SOURCES: readonly unknown[] = ['manual', 'manual_correction', 'lab_import_edited'];

export function needsLpaCheck(row: { source?: unknown; status?: string; createdAt: string }) {
  const created = Date.parse(row.createdAt);
  return row.status === 'active' && TYPED_SOURCES.includes(row.source)
    && created >= MISLABELLED_FROM && created < Date.parse(LPA_FIX_LIVE);
}
