import { useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { tickStep, type ShownSupplementRow, type ShownSupplements, type SupplementProductCard } from '@roadmap/health-core/supplement-list';
import type { Suggestion, SuggestionReference } from '@roadmap/health-core/types';
import { typedSupplementName } from '@roadmap/health-core/supplement-sheet';
import { OpenEvidenceContext, SuggestionCard } from './PlanCards';
import { trackProductEvent } from '../lib/server-api';
import { onHeaderChange, scrollToTop, stickyTop } from '../lib/reveal';
import { eventProduct, productLinkAllowed } from '@roadmap/health-core/us-products';

// The drink sends no product events.
function trackClicked(product: string) {
  const word = eventProduct(product);
  if (word) trackProductEvent('us_product_link_clicked', { product: word });
}

/** Plain asset filename only (no path or external URL), served beside the bundle on Shopify. */
export function productPhotoUrl(name: string | null): string | null {
  return name && /^[a-z0-9-]+\.(png|jpg)$/.test(name) ? new URL(name, import.meta.url).href : null;
}

function Sources({ sources }: { sources?: SuggestionReference[] }) {
  return sources?.length ? <span className="evidence-refs">
    {sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer">{source.label}</a>)}
  </span> : null;
}

// Show product links only for listed hosts. Keep safety text before the points.
function ProductBody({ product, words, confirm }: { product: SupplementProductCard; words: ShownSupplements['words']; confirm: (() => void) | null }) {
  const photo = productPhotoUrl(product.image);
  const link = product.link && productLinkAllowed(product.link.url, 'web') ? product.link : null;
  const safetyId = useId();
  const safety = product.safety.map((line, i) => <p key={line} id={`${safetyId}${i}`} className="supplement-safety">{line}</p>);
  const beside = product.headline || product.subline ? 'head' : product.lines.length ? 'lines' : 'safety';
  const lines = product.lines.map(line => <p key={line} className="supplement-product-line">{line}</p>);
  const top = beside === 'head' ? <>
    {product.headline && <p className="supplement-product-headline">{product.headline}</p>}
    {product.subline && <p className="supplement-product-subline">{product.subline}</p>}
  </> : beside === 'lines' ? lines : safety;
  const head = photo ? <div className="supplement-product-head">
    <div className="supplement-product-photo"><img src={photo} alt="" width={104} height={104}/></div>
    <div className="supplement-product-head-text">{top}</div>
  </div> : top;
  return (
    <div className="supplement-product no-print">
      {beside === 'lines' && safety}
      {head}
      {beside === 'head' && safety}
      {confirm && <button type="button" className="supplement-product-confirm" data-confirm
        aria-describedby={product.safety.map((_, i) => `${safetyId}${i}`).join(' ') || undefined} onClick={confirm}>{words.confirm}</button>}
      {product.points.length > 0 && <ul className="supplement-product-points">
        {product.points.map(point => <li key={point.text}>
          {point.text}
          <Sources sources={point.sources}/>
        </li>)}
      </ul>}
      {beside !== 'lines' && lines}
      {link && <a className="supplement-product-link" href={link.url} target="_blank" rel="noopener"
        onClick={() => trackClicked(product.product)}>
        {link.label}<span aria-hidden="true"> ↗</span>
      </a>}
      {product.linkNote && <p className="supplement-product-note">{product.linkNote}</p>}
      {product.inside.length > 0 && <>
        <h5 className="supplement-inside-title">{words.inside}</h5>
        <div className="supplement-inside">
          {product.inside.map((row, i) => row.card
            ? <SuggestionCard key={row.title} level={6} suggestion={{ ...row.card, title: row.title }} openKey={`${product.product}:${i}`}>
              {row.note && <p className="supplement-inside-note">{row.note}</p>}
              <Sources sources={row.sources}/>
            </SuggestionCard>
            : <div key={row.title} className="suggestion-subsection">
              <h6 className="suggestion-title"><span className="suggestion-head supplement-inside-plain">{row.title}</span></h6>
              {row.note && <p className="supplement-inside-note">{row.note}</p>}
              <Sources sources={row.sources}/>
            </div>)}
        </div>
      </>}
    </div>
  );
}

// Set the typed brand on the input itself, never in an HTML attribute.
function WhichOne({ row, words, onName }: { row: ShownSupplementRow; words: ShownSupplements['words']; onName: (name: string) => void }) {
  const id = useId();
  const typed = row.savedName && row.savedName !== row.name ? row.savedName : '';
  // Last name sent, so Enter followed by blur saves once.
  const sent = useRef(row.savedName ?? row.name);
  const show = (el: HTMLInputElement | null) => {
    if (el && document.activeElement !== el) el.value = typed;
  };
  const save = (text: string) => {
    const name = typedSupplementName(text) || row.name;
    if (name === (row.savedName ?? row.name) || name === sent.current) return;
    sent.current = name;
    onName(name);
  };
  return (
    <div className="supplement-which">
      <label htmlFor={id}>{words.whichOne}</label>
      <input id={id} ref={show} type="text" placeholder={words.placeholder} enterKeyHint="done"
        onBlur={e => save(e.currentTarget.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save(e.currentTarget.value); } }}/>
    </div>
  );
}

// Keep the checkbox beside the open button, never inside it.
export function SupplementTick({ checked, labelledBy, onChange }: { checked: boolean; labelledBy: string; onChange: (checked: boolean, box: HTMLInputElement) => void }) {
  return <label className="supplement-tick-target">
    <input type="checkbox" className="supplement-tick" checked={checked} aria-labelledby={labelledBy} onChange={e => onChange(e.currentTarget.checked, e.currentTarget)}/>
  </label>;
}

export interface SuggestedRowActions {
  /** Save by row key with the name and starting dose for a new generic row. */
  tick: (row: ShownSupplementRow) => void;
  /** Stop the record row identified by savedKey. */
  untick: (row: ShownSupplementRow) => void;
  rename: (row: ShownSupplementRow, name: string) => void;
  dose: (row: ShownSupplementRow) => ReactNode;
}

function SuggestedRow({ row, words, actions, level }: { row: ShownSupplementRow; words: ShownSupplements['words']; actions: SuggestedRowActions; level: 4 | 5 }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const openKey = `list:${row.key}`;
  const shared = useContext(OpenEvidenceContext);
  const isOpen = shared ? shared.opened.has(openKey) : true;
  // For in-card confirmation, focus the add control that names the warning.
  const openCard = () => {
    const head = ref.current?.querySelector<HTMLButtonElement>(':scope > .suggestion-subsection > .suggestion-title .suggestion-head');
    if (head?.getAttribute('aria-expanded') !== 'true') flushSync(() => head?.click());
    ref.current?.querySelector<HTMLButtonElement>('[data-confirm]')?.focus();
  };
  const step = (on: boolean) => {
    const next = tickStep(row, on);
    if (next === 'open') openCard();
    else if (next === 'save') actions.tick(row);
    else actions.untick(row);
  };
  const tick = <SupplementTick checked={row.ticked} labelledBy={titleId} onChange={step}/>;
  const card: Suggestion = row.card
    ? { ...row.card, title: row.title }
    : { id: `product-${row.key}`, category: 'supplements', priority: 'info', title: row.title, description: '' };
  const product = row.product;
  const stick = () => ref.current?.style.setProperty('--supplement-stick', `${stickyTop()}px`);
  // Tracks Shopify Dawn's header, which hides on scroll down and returns on scroll up.
  useEffect(() => (isOpen ? onHeaderChange(stick) : undefined), [isOpen]);
  const toggled = (opening: boolean) => {
    const el = ref.current;
    const word = opening && product && eventProduct(product.product);
    if (word) trackProductEvent('us_product_shown', { product: word });
    if (opening) stick();
    else if (el && el.getBoundingClientRect().top < stickyTop()) scrollToTop(el);
  };
  return (
    <div ref={ref} className="mh-card supplement-row-card">
      <span hidden id={titleId}>{row.title}</span>
      <SuggestionCard suggestion={card} line={row.line} lead={tick} level={level} openKey={openKey} onToggle={toggled}>
        {product && <ProductBody product={product} words={words} confirm={row.confirmInCard && !row.ticked ? () => actions.tick(row) : null}/>}
      </SuggestionCard>
      {row.ticked && row.dose && <div className="supplement-ticked">
        {actions.dose(row)}
        <WhichOne key={row.savedName ?? ''} row={row} words={words} onName={name => actions.rename(row, name)}/>
      </div>}
    </div>
  );
}

export function SuggestedSupplements({ list, actions }: { list: ShownSupplements; actions: SuggestedRowActions }) {
  if (!list.rows.length && !list.group) return null;
  return (
    <div className="suggestion-card suggestion-card--calm supplement-list">
      {list.rows.map(row => <SuggestedRow key={row.key} row={row} words={list.words} actions={actions} level={4}/>)}
      {list.group && <>
        <h4 className="mh-group-label supplement-group-label">{list.group.title}</h4>
        {list.group.rows.map(row => <SuggestedRow key={row.key} row={row} words={list.words} actions={actions} level={5}/>)}
      </>}
    </div>
  );
}
