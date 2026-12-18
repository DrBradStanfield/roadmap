import { useReducer } from 'react';
import { markedStep, tiesSteps, transition, type FigurePlayback, type PlaybackEvent } from '@roadmap/health-core/library/figures/playback';
import type { ReadingPiece, ReadingSection } from '@roadmap/health-core/library/reading';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { FigureStage } from './FigureStage';

type StepControls = { state: FigurePlayback; send: (event: PlaybackEvent) => void };

function Block({ piece, controls }: { piece: ReadingPiece; controls?: StepControls }) {
  switch (piece.kind) {
    case 'paragraph': return <p>{piece.text}</p>;
    case 'prose': return <div className="hr-prose">{piece.runs.map((run, i) => <p key={i}>{run}</p>)}</div>;
    case 'view': return <aside><strong><span aria-hidden="true">“</span>{piece.label}</strong>
      {piece.paragraphs.map((text, i) => <p key={i}>{text}</p>)}</aside>;
    case 'note': return <p className="hr-note" role="note"><span aria-hidden="true">ⓘ </span>{piece.text}</p>;
    case 'list': {
      const List = piece.layout === 'steps' ? 'ol' : 'ul';
      const rows = piece.layout === 'rows';
      return <>
        {piece.lead && <p className="hr-lead">{piece.lead}</p>}
        {/* Builds hr-bullets, hr-rows (with hr-columns) or hr-steps. */}
        <List className={'hr-' + piece.layout + (piece.labelColumn ? ' hr-columns' : '')}>
          {piece.items.map(({ label, text, whole }, i) => rows
            ? <li key={i} aria-label={whole}><strong>{label}</strong> <span>{text}</span></li>
            : <li key={i}>{controls
              ? <button type="button" aria-current={markedStep(controls.state) === i ? 'step' : undefined}
                  aria-pressed={controls.state.kind === 'showing' && controls.state.step === i}
                  onClick={() => controls.send({ kind: 'tapped', step: i })}>{whole}</button>
              : <span>{whole}</span>}</li>)}
        </List>
      </>;
    }
    default: return piece satisfies never;
  }
}

function Section({ section }: { section: ReadingSection }) {
  const scene = section.figure && scenes.get(section.figure);
  const [state, send] = useReducer((s: FigurePlayback, event: PlaybackEvent) =>
    transition(s, event, scene?.segmentEnds.length ?? 0), { kind: 'ready' });
  const figure = scene && <FigureStage scene={scene} state={state} send={send}/>;
  return <section className={section.urgent ? 'hr-urgent' : undefined}>
    <h4>{section.heading}</h4>
    {section.figurePlace === 'leads' && figure}
    {section.pieces.map((piece, i) => {
      const tied = scene && piece.kind === 'list' && piece.layout === 'steps' && tiesSteps(scene.segmentEnds, piece.items.length);
      return <Block key={i} piece={piece} controls={tied ? { state, send } : undefined}/>;
    })}
    {section.figurePlace === 'after' && figure}
  </section>;
}

export function ReadingBlocks({ sections }: { sections: readonly ReadingSection[] }) {
  return <>{sections.map(section => <Section key={section.heading} section={section}/>)}</>;
}
