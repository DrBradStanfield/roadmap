import { useReducer } from 'react';
import { markedStep, tiesSteps, transition, type FigurePlayback, type PlaybackEvent } from '@roadmap/health-core/library/figures/playback';
import type { ReadingSection } from '@roadmap/health-core/library/reading';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { FigureStage } from './FigureStage';
import { Block, type StepControls } from './ReadingText';

function Section({ section }: { section: ReadingSection }) {
  const scene = section.figure && scenes.get(section.figure);
  const [state, send] = useReducer((s: FigurePlayback, event: PlaybackEvent) =>
    transition(s, event, scene?.segmentEnds.length ?? 0), { kind: 'ready' });
  const figure = scene && <FigureStage scene={scene} state={state} send={send}/>;
  const controls: StepControls = {
    marked: markedStep(state), shown: state.kind === 'showing' ? state.step : undefined,
    tap: step => send({ kind: 'tapped', step }),
  };
  return <section className={section.urgent ? 'hr-urgent' : undefined}>
    <h4>{section.heading}</h4>
    {section.figurePlace === 'leads' && figure}
    {section.pieces.map((piece, i) => {
      const tied = scene && piece.kind === 'list' && piece.layout === 'steps' && tiesSteps(scene.segmentEnds, piece.items.length);
      return <Block key={i} piece={piece} controls={tied ? controls : undefined}/>;
    })}
    {section.figurePlace === 'after' && figure}
  </section>;
}

export function ReadingBlocks({ sections }: { sections: readonly ReadingSection[] }) {
  return <>{sections.map(section => <Section key={section.heading} section={section}/>)}</>;
}
