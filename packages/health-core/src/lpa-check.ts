// From the release of 25daf668 until faf3053c went live, the US-units field
// was labelled mg/L and read at 0.24 nmol/L per mg/L, so a US lab's mg/dL
// number typed there is stored 10x low. No migration: the page asks about
// each such row.
// Start: 25daf668 (commit 03:52:52Z) went out first on GitHub Pages (Actions
// run 34081135907, released 2026-09-07T03:53:45Z), then on Shopify (Deploy
// run 34081483149, head 098815a7, ran 03:59:28Z to 04:07:03Z). A Shopify tab
// still on the old factor in that overlap, up to about 13 minutes, plus any
// tab left open, stored typed x 2.4, which reads 10x high here, so its
// buttons fall out of range or match no report: safe.
// End: faf3053c went out on Pages at 2026-10-13T02:03:48Z, and on Shopify by
// a manual release, health-roadmap-835 (prod) and health-roadmap-edu-101
// (edu), logged in the release session at 2026-10-13T02:29:15Z.
// A tab opened before the fix's release and kept open after it still ran the
// old field; a row it wrote is not asked about.
const MISLABELLED_FROM = Date.parse('2026-09-07T03:53:45Z');
const LPA_FIX_LIVE = '2026-10-13T02:30:00Z';
// The connector, the CLI and a chat prefill write these too, and stored their
// rows right; the question's number-and-unit answers keep those rows safe.
const TYPED_SOURCES: readonly unknown[] = ['manual', 'manual_correction', 'lab_import_edited'];

export function needsLpaCheck(row: { source?: unknown; status?: string; createdAt: string }) {
  const created = Date.parse(row.createdAt);
  return row.status === 'active' && TYPED_SOURCES.includes(row.source)
    && created >= MISLABELLED_FROM && created < Date.parse(LPA_FIX_LIVE);
}
