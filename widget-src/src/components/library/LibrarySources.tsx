import { libraryLabels } from '@roadmap/health-core/library/labels';
import type { LibrarySource } from '@roadmap/health-core/library/types';

function secure(url: string) {
  try { return new URL(url).protocol === 'https:'; }
  catch { return false; }
}

// Paper uses the same links and labels without a disclosure control.
export function LibrarySources({ sources, fold, print }: { print?: boolean; sources: readonly LibrarySource[]; fold: boolean }) {
  if (sources.length === 0) return null;
  const list = <ul role="list">{sources.map(({ label, url }, i) => <li key={i}>
    {secure(url) ? <a href={url} rel="noopener noreferrer" target="_blank">{label}</a> : label}
  </li>)}</ul>;
  return print ? <><h4>{libraryLabels.sources}</h4>{list}</> :
    <details className="hr-sources" open={!fold}><summary>{libraryLabels.sources}</summary>{list}</details>;
}
