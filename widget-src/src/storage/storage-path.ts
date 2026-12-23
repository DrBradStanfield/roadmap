export function encodeStoragePath(path: string): string {
  // Title truncation can leave lone surrogates. URL replaces them with U+FFFD,
  // but encodeURIComponent throws on them.
  const wellFormed = Array.from(path, character => {
    const unit = character.charCodeAt(0);
    return character.length === 1 && unit >= 0xd800 && unit <= 0xdfff ? '\ufffd' : character;
  }).join('');
  return wellFormed.split('/').map(encodeURIComponent).join('/');
}

// Reads only. Null means the same request as url.
// URL fragments never reach the server, but %xx escapes do.
export function legacyDocumentUrl(url: string, base: string, ref: string): string | null {
  const legacy = new URL(base + ref);
  legacy.hash = '';
  return legacy.href === new URL(url).href ? null : legacy.href;
}
