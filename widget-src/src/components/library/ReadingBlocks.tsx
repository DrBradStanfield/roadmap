import type { ReadingSection } from '@roadmap/health-core/library/reading';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { useFigurePlayer } from './FigureStage';
import { Block } from './ReadingText';

function Section({ section }: { section: ReadingSection }) {
  const { stage: figure, controls } = useFigurePlayer(section.figure && scenes.get(section.figure));
  return <section className={section.urgent ? 'hr-urgent' : undefined}>
    <h4>{section.heading}</h4>
    {section.figurePlace === 'leads' && figure}
    {section.pieces.map((piece, i) =>
      <Block key={i} piece={piece} controls={piece.kind === 'list' && piece.tiesFigure ? controls : undefined}/>)}
    {section.figurePlace === 'after' && figure}
  </section>;
}

export function ReadingBlocks({ sections }: { sections: readonly ReadingSection[] }) {
  return <>{sections.map(section => <Section key={section.heading} section={section}/>)}</>;
}
