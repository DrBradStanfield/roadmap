import { aboutPage, libraryPageOf } from '@roadmap/health-core/library/catalogue';
import { libraryReading } from '@roadmap/health-core/library/reading';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { LibrarySources } from './LibrarySources';
import { LibraryIndex, type OpenReading } from './LibraryIndex';
import { ReadingBlocks } from './ReadingBlocks';
import { focusHeading, Unavailable } from './LibraryRoute';

export function LibraryReader({ id }: { id: string }) {
  const page = libraryPageOf(id);
  if (!page) return <Unavailable/>;
  return <article>
    <p className="hr-group">{page.group}</p>
    <h3 tabIndex={-1} ref={focusHeading}>{page.title}</h3>
    <p className="hr-summary">{page.summary}</p>
    <ReadingBlocks page={page} sections={libraryReading(id)?.sections}/>
    <LibrarySources sources={page.sources}/>
  </article>;
}

export type Destination = { kind: 'about'; metric: string } | { kind: 'guides' } | { kind: 'reading'; id: string };

export default function Library({ destination, open }: { destination: Destination; open: OpenReading }) {
  switch (destination.kind) {
    case 'guides': return <LibraryIndex open={open}/>;
    case 'reading': return <LibraryReader id={destination.id}/>;
    case 'about': {
      const link = aboutPage(destination.metric);
      return link && <div className="hr-library no-print"><button type="button" className="hr-guide" onClick={e => open(link.id, e.currentTarget)}>
        {libraryLabels.about} {link.title}
      </button></div>;
    }
  }
}
