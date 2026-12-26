import { lazy, Suspense, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { CARD_FIGURE_ASPECT, type CardFigure } from '@roadmap/health-core/library/figures/cards';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { retryingImport, retryUrl } from '../../lib/retrying-import';
import { scrollToTop } from '../../lib/reveal';
import { CardFigureLegend } from './CardFigureLegend';
import { CardFigureSteps } from './CardFigureSteps';

const load = retryingImport<typeof import('./LibraryReader')>(() => import('./LibraryReader'), attempt =>
  import(/* @vite-ignore */ retryUrl(import.meta.url, 'health-plan-v2-LibraryReader.js', attempt)));

export function focusHeading(el: HTMLElement | null) {
  if (!el || el.closest('[hidden]')) return;
  scrollToTop(el.closest<HTMLElement>('.hr-library'));
  el.focus({ preventScroll: true });
}

export function Unavailable() {
  return <h3 ref={focusHeading} tabIndex={-1}>{libraryLabels.unavailable}</h3>;
}

function onDemand<P>(pick: (library: typeof import('./LibraryReader')) => ComponentType<P>, missing: ComponentType<P>) {
  let current: LazyExoticComponent<ComponentType<P>> | null = null;
  return () => current ??= lazy(() => load().then(library => ({ default: pick(library) })).catch(() => {
    current = null;
    return { default: missing };
  }));
}

const takeLibrary = onDemand<{ id: string }>(library => library.default, Unavailable);
const takeCardFigure = onDemand<{ card: CardFigure }>(library => library.CardFigureView, CardFigureSteps);

function CardFigureLoading({ card }: { card: CardFigure }) {
  return <>
    <div className="hr-reserved" aria-hidden="true">
      <div className="hr-figure" style={{ aspectRatio: CARD_FIGURE_ASPECT }}/>
      <CardFigureLegend card={card}/>
    </div>
    <CardFigureSteps card={card}/>
  </>;
}

export function CardFigureRoute({ card }: { card: CardFigure }) {
  const [View] = useState(takeCardFigure);
  return <div className="hr-library hr-card-figure">
    <Suspense fallback={<CardFigureLoading card={card}/>}><View card={card}/></Suspense>
  </div>;
}

export function LibraryRoute({ id, back }: { id: string; back: () => void }) {
  const [Library] = useState(takeLibrary);
  return <div className="hr-library no-print">
    <button type="button" className="md-back" onClick={back}>‹ {libraryLabels.back}</button>
    <Suspense fallback={null}><Library id={id}/></Suspense>
  </div>;
}
