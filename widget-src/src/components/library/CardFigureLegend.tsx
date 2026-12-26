import type { CardFigure, FigureShade } from '@roadmap/health-core/library/figures/cards';

export function CardFigureLegend({ card, paint }: { card: CardFigure; paint?: (shade: FigureShade) => string }) {
  return <ul className="hr-legend" aria-label={card.legendLabel}>
    {card.legend.map(({ label, shape, fill, edge }) =>
      <li key={label}><span className={'hr-mark hr-mark-' + shape} aria-hidden="true"
        style={{ background: paint?.(fill), borderColor: edge && paint?.(edge) }}/>{label}</li>)}
  </ul>;
}
