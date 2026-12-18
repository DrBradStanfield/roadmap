import type { ReadingPiece, ReadingSection } from '@roadmap/health-core/library/reading';

function Block({ piece, print }: { print?: boolean; piece: ReadingPiece }) {
  switch (piece.kind) {
    case 'paragraph': return <p>{piece.text}</p>;
    case 'prose': return <>{piece.runs.map((run, i) => <p key={i}>{run}</p>)}</>;
    case 'view': return <aside><strong>{piece.label}</strong>
      {piece.paragraphs.map((text, i) => <p key={i}>{text}</p>)}</aside>;
    case 'note': return <p className="hr-note" role="note">{!print && <span aria-hidden="true">ⓘ </span>}{piece.text}</p>;
    case 'list': {
      const List = piece.layout === 'steps' ? 'ol' : 'ul';
      const rows = piece.layout === 'rows';
      return <>
        {piece.lead && <p><strong>{piece.lead}</strong></p>}
        <List className={rows ? (piece.labelColumn ? 'hr-rows hr-columns' : 'hr-rows') : undefined}>
          {piece.items.map(({ label, text, whole }, i) => rows
            ? <li key={i} aria-label={whole}><strong>{label}</strong> <span>{text}</span></li>
            : <li key={i}>{whole}</li>)}
        </List>
      </>;
    }
    default: return piece satisfies never;
  }
}

export function ReadingText({ sections, draw, print }: { print?: boolean; draw?: (id: NonNullable<ReadingSection['figure']>) => React.ReactNode; sections: readonly ReadingSection[] }) {
  return <>{sections.map(section => {
    const figure = section.figure && draw?.(section.figure);
    return <section key={section.heading} className={section.urgent ? 'hr-urgent' : undefined}>
      <h4>{section.heading}</h4>
      {section.figurePlace === 'leads' && figure}
      {section.pieces.map((piece, i) => <Block print={print} key={i} piece={piece}/>)}
      {section.figurePlace === 'after' && figure}
    </section>;
  })}</>;
}
