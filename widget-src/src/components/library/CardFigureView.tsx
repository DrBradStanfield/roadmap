import type { CSSProperties } from 'react';
import type { CardFigure, FigureShade } from '@roadmap/health-core/library/figures/cards';
import { palette } from '@roadmap/health-core/library/figures/palette';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { useMatchMedia } from '../../lib/useIsMobile';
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
    {stage && <ul className="hr-legend" aria-label={card.legendLabel}>
      {card.legend.map(({ label, shape, fill, edge }) => {
        const swatch: CSSProperties = { background: paint(fill, mode), borderColor: edge && paint(edge, mode) };
        return <li key={label}><span className={'hr-mark hr-mark-' + shape} style={swatch} aria-hidden="true"/>{label}</li>;
      })}
    </ul>}
    <CardFigureSteps card={card} controls={controls}/>
  </>;
}
