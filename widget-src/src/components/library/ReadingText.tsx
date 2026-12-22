import type { ReadingPiece, ReadingSection } from '@roadmap/health-core/library/reading';

// `shown` is the tapped step.
// Keep playback code out of this file so paper does not load it.
export type StepControls = { marked?: number; shown?: number; tap: (step: number) => void };

export function Block({ piece, controls, print }: { piece: ReadingPiece; controls?: StepControls; print?: boolean }) {
  switch (piece.kind) {
    case 'paragraph': return <p>{piece.text}</p>;
    case 'prose': return <div className="hr-prose">{piece.runs.map((run, i) => <p key={i}>{run}</p>)}</div>;
    case 'view': return <aside><strong>{!print && <span aria-hidden="true">“</span>}{piece.label}</strong>
      {piece.paragraphs.map((text, i) => <p key={i}>{text}</p>)}</aside>;
    case 'note': return <p className="hr-note" role="note">{!print && <span aria-hidden="true">ⓘ </span>}{piece.text}</p>;
    case 'list': {
      const List = piece.layout === 'steps' ? 'ol' : 'ul';
      const rows = piece.layout === 'rows';
      return <>
        {piece.lead && <p className="hr-lead">{piece.lead}</p>}
        <List className={'hr-' + piece.layout + (piece.labelColumn ? ' hr-columns' : '')}>
          {piece.items.map(({ label, text, whole }, i) => rows
            ? <li key={i} aria-label={whole}><strong>{label}</strong> <span>{text}</span></li>
            : <li key={i}>{controls
              ? <button type="button" aria-current={controls.marked === i ? 'step' : undefined}
                  aria-pressed={controls.shown === i}
                  onClick={() => controls.tap(i)}>{whole}</button>
              : <span>{whole}</span>}</li>)}
        </List>
      </>;
    }
    default: return piece satisfies never;
  }
}

export function ReadingText({ sections }: { sections: readonly ReadingSection[] }) {
  return <>{sections.map(section => <section key={section.heading} className={section.urgent ? 'hr-urgent' : undefined}>
    <h4>{section.heading}</h4>
    {section.pieces.map((piece, i) => <Block print key={i} piece={piece}/>)}
  </section>)}</>;
}
