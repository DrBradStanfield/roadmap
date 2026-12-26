import type { CardFigure, FigureShade } from '@roadmap/health-core/library/figures/cards';
import { palette } from '@roadmap/health-core/library/figures/palette';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { useMatchMedia } from '../../lib/useIsMobile';
import { CardFigureLegend } from './CardFigureLegend';
import { CardFigureSteps } from './CardFigureSteps';
import { useFigurePlayer } from './FigureStage';

function paint({ colour, opacity = 1 }: FigureShade, mode: 'light' | 'strongLight') {
  return `color-mix(in srgb, ${palette[colour][mode]} ${opacity * 100}%, transparent)`;
}

export function CardFigureView({ card }: { card: CardFigure }) {
  const { stage, controls } = useFigurePlayer(scenes.get(card.figure));
  const mode = useMatchMedia('(prefers-contrast: more)') ? 'strongLight' : 'light';
  return <>
    {stage}
    {stage && <CardFigureLegend card={card} paint={shade => paint(shade, mode)}/>}
    <CardFigureSteps card={card} controls={controls}/>
  </>;
}
