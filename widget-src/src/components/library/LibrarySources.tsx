import { libraryLabels } from '@roadmap/health-core/library/labels';
import type { LibrarySource } from '@roadmap/health-core/library/types';

function secure(url: string) {
  try { return new URL(url).protocol === 'https:'; }
  catch { return false; }
}

export function LibrarySources({ sources }: { sources: readonly LibrarySource[] }) {
  return <details>
    <summary>{libraryLabels.sources}</summary>
    <ul>{sources.map(({ label, url }, i) => <li key={i}>
      {secure(url) ? <a href={url} rel="noopener noreferrer" target="_blank">{label}</a> : label}
    </li>)}</ul>
  </details>;
}
