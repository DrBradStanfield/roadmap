import type { ReadingPiece, ReadingSection } from '@roadmap/health-core/library/reading';

function Block({ piece }: { piece: ReadingPiece }) {
  switch (piece.kind) {
    case 'paragraph': return <p>{piece.text}</p>;
    case 'prose': return <>{piece.runs.map((run, i) => <p key={i}>{run}</p>)}</>;
    case 'view': return <aside><strong>{piece.label}</strong>
      {piece.paragraphs.map((text, i) => <p key={i}>{text}</p>)}</aside>;
    case 'note': return <p className="hr-note" role="note"><span aria-hidden="true">ⓘ </span>{piece.text}</p>;
    case 'list': {
      const List = piece.ordered ? 'ol' : 'ul';
      return <>
        {piece.lead && <p><strong>{piece.lead}</strong></p>}
        <List>{piece.items.map(({ label, text }, i) =>
          <li key={i}>{label && <strong>{label}</strong>}{text}</li>)}</List>
      </>;
    }
    default: return piece satisfies never;
  }
}

export function ReadingBlocks({ sections }: { sections: readonly ReadingSection[] }) {
  return <>{sections.map(section =>
    <section key={section.heading} className={section.urgent ? 'hr-urgent' : undefined}>
      <h4>{section.heading}</h4>
      {/* Future illustrations use section.figure and figurePlace around these words. */}
      {section.pieces.map((piece, i) => <Block key={i} piece={piece}/>)}
    </section>)}</>;
}
