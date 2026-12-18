import type { ReadingPiece, ReadingSection } from '@roadmap/health-core/library/reading';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { FigureStage } from './FigureStage';

function Block({ piece }: { piece: ReadingPiece }) {
  switch (piece.kind) {
    case 'paragraph': return <p>{piece.text}</p>;
    case 'prose': return <>{piece.runs.map((run, i) => <p key={i}>{run}</p>)}</>;
    case 'view': return <aside><strong>{piece.label}</strong>
      {piece.paragraphs.map((text, i) => <p key={i}>{text}</p>)}</aside>;
    case 'note': return <p className="hr-note" role="note"><span aria-hidden="true">ⓘ </span>{piece.text}</p>;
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

export function ReadingBlocks({ sections }: { sections: readonly ReadingSection[] }) {
  return <>{sections.map(section => {
    const scene = section.figure && scenes.get(section.figure);
    const figure = scene && <FigureStage key={section.figure} scene={scene}/>;
    return <section key={section.heading} className={section.urgent ? 'hr-urgent' : undefined}>
      <h4>{section.heading}</h4>
      {section.figurePlace === 'leads' && figure}
      {section.pieces.map((piece, i) => <Block key={i} piece={piece}/>)}
      {section.figurePlace === 'after' && figure}
    </section>;
  })}</>;
}
