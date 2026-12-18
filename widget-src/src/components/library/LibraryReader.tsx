import { libraryPageOf } from '@roadmap/health-core/library/catalogue';
import { readingOf } from '@roadmap/health-core/library/reading';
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
    <ReadingBlocks sections={readingOf(page)}/>
    <LibrarySources sources={page.sources}/>
  </article>;
}

export type Destination = { kind: 'guides' } | { kind: 'reading'; id: string };

export default function Library({ destination, open }: { destination: Destination; open: OpenReading }) {
  switch (destination.kind) {
    case 'guides': return <LibraryIndex open={open}/>;
    case 'reading': return <LibraryReader id={destination.id}/>;
  }
}
