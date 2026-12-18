import { libraryLabels } from '@roadmap/health-core/library/labels';
import type { LibrarySource } from '@roadmap/health-core/library/types';

function secure(url: string) {
  try { return new URL(url).protocol === 'https:'; }
  catch { return false; }
}

export function LibrarySources({ sources, fold }: { sources: readonly LibrarySource[]; fold: boolean }) {
  const items = <ul>{sources.map(({ label, url }, i) => <li key={i}>
    {secure(url) ? <a href={url} rel="noopener noreferrer" target="_blank">{label}</a> : label}
  </li>)}</ul>;
  return fold ? <details><summary>{libraryLabels.sources}</summary>{items}</details>
    : <section><h4>{libraryLabels.sources}</h4>{items}</section>;
}
