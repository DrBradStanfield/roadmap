/** Whether a guide's source opens as a link: https only (US-58 AC4); any other address shows as plain text. The web
 *  draws by this rule; the iPhone keeps its own check where it opens a link (LibraryModels.swift `LibrarySource.link`)
 *  and replays the same table, `__fixtures__/library-source-link-cases.json` (US-77 AC43). */
export function isSourceLink(url: string): boolean {
  try { return new URL(url).protocol === 'https:'; }
  catch { return false; }
}
