import { lazy, Suspense, useState } from 'react';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { retryingImport, retryUrl } from '../../lib/retrying-import';
import { scrollToTop } from '../../lib/reveal';
import type { OpenReading } from './LibraryIndex';
import type { Destination } from './LibraryReader';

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

export function LibraryRoute({ destination, open, back }: {
  destination: Destination; open: OpenReading; back: () => void;
}) {
  const [Library] = useState(() => lazy(() => load().catch(() => ({
    default: destination.kind === 'about' ? () => null : Unavailable,
  }))));
  const content = <Suspense fallback={null}><Library destination={destination} open={open}/></Suspense>;
  if (destination.kind === 'about') return content;
  return <div className="hr-library no-print">
    <button type="button" onClick={back}>{libraryLabels.back}</button>
    {content}
  </div>;
}
