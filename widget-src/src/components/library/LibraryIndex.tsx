import { libraryIndex } from '@roadmap/health-core/library/catalogue';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import type { LibraryPageId } from '@roadmap/health-core/library/types';
import { focusHeading } from './LibraryRoute';

export type OpenReading = (id: LibraryPageId, from: HTMLElement) => void;

export function LibraryIndex({ open }: { open: OpenReading }) {
  return <>
    <h3 ref={focusHeading} tabIndex={-1}>{libraryLabels.guides}</h3>
    {libraryIndex().groups.map(group => <section key={group.title}>
      <h4>{group.title}</h4>
      {group.pages.map(page => <button key={page.id} type="button" className="hr-guide"
        onClick={event => open(page.id, event.currentTarget)}>
        <strong>{page.title}</strong><span>{page.summary}</span>
      </button>)}
    </section>)}
  </>;
}
