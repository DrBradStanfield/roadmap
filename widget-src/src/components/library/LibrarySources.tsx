import { libraryLabels } from '@roadmap/health-core/library/labels';
import type { LibrarySource } from '@roadmap/health-core/library/types';

function secure(url: string) {
  try { return new URL(url).protocol === 'https:'; }
  catch { return false; }
}

// A page passes health-core's `foldSources`; a question sheet, when the web has one, will pass its card's own.
export function LibrarySources({ sources, fold }: { sources: readonly LibrarySource[]; fold: boolean }) {
  if (sources.length === 0) return null;
  return <details className="hr-sources" open={!fold}>
    <summary>{libraryLabels.sources}</summary>
    <ul role="list">{sources.map(({ label, url }, i) => <li key={i}>
      {secure(url) ? <a href={url} rel="noopener noreferrer" target="_blank">{label}</a> : label}
    </li>)}</ul>
  </details>;
}
