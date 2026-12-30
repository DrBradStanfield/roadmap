// The legacy US field used 0.24 nmol/L per mg/L, so mg/dL entries read tenfold low. An old Shopify tab can
// write at 2.4 instead and read tenfold high. Open tabs can bypass this check.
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
