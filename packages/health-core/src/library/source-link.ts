// Trust only HTTPS. Show other addresses as plain text.
 // Keep in sync with LibraryModels.swift (LibrarySource.link).
export function isSourceLink(url: string): boolean {
  try { return new URL(url).protocol === 'https:'; }
  catch { return false; }
}
