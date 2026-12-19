import { libraryPageOf } from '@roadmap/health-core/library/catalogue';
import { libraryReading } from '@roadmap/health-core/library/reading';
import { LibrarySources } from './LibrarySources';
import { LibraryIndex, type OpenReading } from './LibraryIndex';
import { ReadingBlocks } from './ReadingBlocks';
import { focusHeading, Unavailable } from './LibraryRoute';

export function LibraryReader({ id }: { id: string }) {
  const page = libraryPageOf(id);
  const reading = libraryReading(id);
  if (!page || !reading) return <Unavailable/>;
  return <article>
    <p className="hr-group">{page.group}</p>
    <h3 tabIndex={-1} ref={focusHeading}>{page.title}</h3>
    <p className="hr-summary">{page.summary}</p>
    <ReadingBlocks key={page.id} sections={reading.sections}/>
    <LibrarySources sources={page.sources} fold={reading.foldSources}/>
  </article>;
}

export type Destination = { kind: 'guides' } | { kind: 'reading'; id: string };

export default function Library({ destination, open }: { destination: Destination; open: OpenReading }) {
  switch (destination.kind) {
    case 'guides': return <LibraryIndex open={open}/>;
    case 'reading': return <LibraryReader id={destination.id}/>;
  }
}
