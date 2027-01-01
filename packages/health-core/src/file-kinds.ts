// Web blob URLs run in the page's origin. Never allow SVG, HTML, XML or other scriptable formats.

// The first extension names a file that has none.
export const VIEWABLE_KINDS = [
  { type: 'application/pdf', extensions: ['pdf'] },
  { type: 'image/png', extensions: ['png'] },
  { type: 'image/jpeg', extensions: ['jpeg', 'jpg'] },
  { type: 'image/heic', extensions: ['heic'] },
] as const satisfies readonly { type: string; extensions: readonly string[] }[];

interface Preview {
  name: string;
  type: (typeof VIEWABLE_KINDS)[number]['type'];
}

// Follow iOS pathExtension for the last dot. Ignore a lone leading dot, empty suffix or suffix with spaces.
function extensionIn(name: string): string | null {
  const dot = name.lastIndexOf('.');
  const ext = name.slice(dot + 1);
  return dot > 0 && ext !== '' && !ext.includes(' ') ? ext.toLowerCase() : null;
}

function bareType(type: string | null): string {
  const text = type ?? '';
  const end = text.indexOf(';');
  return (end < 0 ? text : text.slice(0, end)).trim().toLowerCase();
}

// Pass the cloud's servedType when available. Dropbox and GitHub serve untyped bytes as application/octet-stream.
export function originalPreview(fileName: string, storedType: string | null, servedType = ''): Preview | null {
  const name = fileName.slice(fileName.lastIndexOf('/') + 1);
  const ext = extensionIn(name);
  const kind = ext !== null
    ? VIEWABLE_KINDS.find((k) => k.extensions.some((e) => e === ext))
    : VIEWABLE_KINDS.find((k) => k.type === bareType(storedType));
  const agrees = (type: string | null) => ['', 'application/octet-stream', kind?.type].includes(bareType(type));
  if (!kind || !agrees(storedType) || !agrees(servedType)) return null;
  return { name: ext !== null ? name : `${name || 'document'}.${kind.extensions[0]}`, type: kind.type };
}
