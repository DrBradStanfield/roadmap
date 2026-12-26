import type { CardFigure } from '@roadmap/health-core/library/figures/cards';
import { Block, type StepControls } from './ReadingText';

export function CardFigureSteps({ card, controls }: { card: CardFigure; controls?: StepControls }) {
  return <Block controls={controls} piece={{
    kind: 'list', ordered: true, layout: 'steps', items: card.steps.map(text => ({ text, whole: text })),
  }}/>;
}
