import type { LibraryBlock, LibraryPage } from '@roadmap/health-core/library/types';
import type { ReadingPiece, ReadingSection } from '@roadmap/health-core/library/reading';

function Block({ piece }: { piece: ReadingPiece | LibraryBlock }) {
  switch (piece.kind) {
    case 'paragraph': return <p>{piece.text}</p>;
    case 'prose': return <>{piece.runs.map((run, i) => <p key={i}>{run}</p>)}</>;
    case 'view': return <aside><strong>{piece.label}</strong>
      {piece.paragraphs.map((text, i) => <p key={i}>{text}</p>)}</aside>;
    case 'note': return <p className="hr-note" role="note">{piece.text}</p>;
    case 'steps':
    case 'bullets': {
      const List = piece.kind === 'steps' ? 'ol' : 'ul';
      return <List>{piece.items.map((text, i) => <li key={i}>{text}</li>)}</List>;
    }
    case 'list': {
      const List = piece.ordered ? 'ol' : 'ul';
      return <>
        {piece.lead && <p><strong>{piece.lead}</strong></p>}
        <List>{piece.items.map(({ label, text }, i) =>
          <li key={i}>{label && <strong>{label}</strong>}{text}</li>)}</List>
      </>;
    }
  }
}

export function ReadingBlocks({ page, sections }: { page: LibraryPage; sections?: readonly ReadingSection[] }) {
  const known = sections?.every(section => section.pieces.every(piece =>
    ['paragraph', 'prose', 'view', 'note', 'list', 'figure'].includes(piece.kind)));
  if (!sections || !known) return <>{page.sections.map(({ heading, blocks }) =>
    <section key={heading}><h4>{heading}</h4>
      {blocks.map((piece, i) => <Block key={i} piece={piece}/>)}
    </section>)}</>;

  return <>{sections.map(section =>
    <section key={section.heading} className={section.urgent ? 'hr-urgent' : undefined}>
      <h4>{section.heading}</h4>
      {/* Future illustrations use section.figure and figurePlace around these words. */}
      {section.pieces.map((piece, i) => <Block key={i} piece={piece}/>)}
    </section>)}</>;
}
