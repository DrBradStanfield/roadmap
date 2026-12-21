// US-80: the Supplements topic's suggested list, drawn as health-core gives it (supplement-list.ts shownSupplements,
// over the US overlay's menu on the Shopify build). A row is a tick and a card: the tick saves or stops a supplement
// row keyed by the row's key; the card opens the row's explainer, or a product's card. The web decides nothing.
import { useId, useRef, type ReactNode } from 'react';
import type { ShownSupplementRow, ShownSupplements, SupplementProductCard } from '@roadmap/health-core/supplement-list';
import type { Suggestion } from '@roadmap/health-core/types';
import { typedSupplementName } from '@roadmap/health-core/supplement-sheet';
import { SuggestionCard } from './PlanCards';
import { trackProductEvent } from '../lib/server-api';
import { scrollToTop, stickyTop } from '../lib/reveal';
import { productLinkAllowed, type UsProduct } from '@roadmap/health-core/us-products';

/** A photo's address: a plain file name the Shopify build serves beside this bundle (extensions/health-tool-widget/assets),
 *  never a path or another site. The Pages build shows no product, so it ships no photo. */
export function productPhotoUrl(name: string | null): string | null {
  return name && /^[a-z0-9-]+\.(png|jpg)$/.test(name) ? new URL(name, import.meta.url).href : null;
}

/** A product's card body: photo, its safety text first, headline, sub-line, cited points, lines, its link (only to a
 *  listed host, US-80 AC21), then what is inside. Never printed. */
function ProductBody({ product, inside }: { product: SupplementProductCard; inside: string }) {
  const photo = productPhotoUrl(product.image);
  const link = product.link && productLinkAllowed(product.link.url, 'web') ? product.link : null;
  return (
    <div className="supplement-product no-print">
      {photo && <div className="supplement-product-photo"><img src={photo} alt="" width={180} height={180}/></div>}
      {product.safety.map(line => <p key={line} className="supplement-safety">{line}</p>)}
      {product.headline && <p className="supplement-product-headline">{product.headline}</p>}
      {product.subline && <p className="supplement-product-subline">{product.subline}</p>}
      {product.points.length > 0 && <ul className="supplement-product-points">
        {product.points.map(point => <li key={point.text}>
          {point.text}
          {point.sources.length > 0 && <span className="evidence-refs">
            {point.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer">{source.label}</a>)}
          </span>}
        </li>)}
      </ul>}
      {product.lines.map(line => <p key={line} className="supplement-product-line">{line}</p>)}
      {link && <a className="supplement-product-link" href={link.url} target="_blank" rel="noopener"
        onClick={() => trackProductEvent('us_product_link_clicked', { product: product.product as UsProduct })}>
        {link.label}<span aria-hidden="true"> ↗</span>
      </a>}
      {product.linkNote && <p className="supplement-product-note">{product.linkNote}</p>}
      {product.inside.length > 0 && <>
        <h5 className="supplement-inside-title">{inside}</h5>
        <div className="supplement-inside">
          {product.inside.map((row, i) => row.card
            ? <SuggestionCard key={row.title} suggestion={{ ...row.card, title: row.title }} openKey={`${product.product}:${i}`}>
              {row.note && <p className="supplement-inside-note">{row.note}</p>}
            </SuggestionCard>
            // A label-only row: the list's row, with nothing to open.
            : <div key={row.title} className="suggestion-subsection">
              <h4 className="suggestion-title supplement-inside-plain">{row.title}</h4>
              {row.note && <p className="supplement-inside-note">{row.note}</p>}
            </div>)}
        </div>
      </>}
    </div>
  );
}

/** A ticked generic row's "Which one?" box: a brand typed here becomes the row's saved name; cleared, the row's own
 *  name comes back. Its text is set on the box itself, never written into an attribute. */
function WhichOne({ row, words, onName }: { row: ShownSupplementRow; words: ShownSupplements['words']; onName: (name: string) => void }) {
  const id = useId();
  const typed = row.savedName && row.savedName !== row.name ? row.savedName : '';
  const show = (el: HTMLInputElement | null) => {
    if (el && document.activeElement !== el) el.value = typed;
  };
  return (
    <div className="supplement-which">
      <label htmlFor={id}>{words.whichOne}</label>
      <input id={id} ref={show} type="text" placeholder={words.placeholder} onBlur={e => {
        const name = typedSupplementName(e.currentTarget.value) || row.name;
        if (name !== (row.savedName ?? row.name)) onName(name);
      }}/>
    </div>
  );
}

/** A tick: a 22px box in a 44px target, named by the row's title (`labelledBy`), beside the row's open button, never in it. */
export function SupplementTick({ checked, labelledBy, onChange }: { checked: boolean; labelledBy: string; onChange: (checked: boolean) => void }) {
  return <label className="supplement-tick-target">
    <input type="checkbox" className="supplement-tick" checked={checked} aria-labelledby={labelledBy} onChange={e => onChange(e.currentTarget.checked)}/>
  </label>;
}

export interface SuggestedRowActions {
  /** Saves a ticked row: its key, name and the dose a new generic row starts with. */
  tick: (row: ShownSupplementRow) => void;
  untick: (row: ShownSupplementRow) => void;
  rename: (row: ShownSupplementRow, name: string) => void;
  /** A ticked generic row's dose controls, today's (SupplementsSection). */
  dose: (row: ShownSupplementRow) => ReactNode;
}

function SuggestedRow({ row, words, actions }: { row: ShownSupplementRow; words: ShownSupplements['words']; actions: SuggestedRowActions }) {
  const titleId = useId();
  const tick = <SupplementTick checked={row.ticked} labelledBy={titleId} onChange={on => (on ? actions.tick(row) : actions.untick(row))}/>;
  // A product opens its card; a generic row opens its explainer. The row's own title is the table's. This list's closed
  // rows carry no "Read before starting": the safety line is read in the open card (owner's ruling 2026-12-21).
  const card: Suggestion = row.card
    ? { ...row.card, title: row.title }
    : { id: `product-${row.key}`, category: 'supplements', priority: 'info', title: row.title, description: '' };
  const product = row.product;
  const ref = useRef<HTMLDivElement>(null);
  // An open row's title row sticks under the theme's header, measured as it opens (supplements.css). Closed from
  // there, the row comes back to the top of the screen, not left far above it as its card folds away.
  const toggled = (opening: boolean) => {
    const el = ref.current;
    if (opening && product) trackProductEvent('us_product_shown', { product: product.product as UsProduct });
    if (opening) el?.style.setProperty('--supplement-stick', `${stickyTop()}px`);
    else if (el && el.getBoundingClientRect().top < stickyTop()) scrollToTop(el);
  };
  return (
    <div ref={ref} className="mh-card supplement-row-card">
      <span hidden id={titleId}>{row.title}</span>
      <SuggestionCard suggestion={card} line={row.line} lead={tick} openKey={`list:${row.key}`} onToggle={toggled}>
        {product && <ProductBody product={product} inside={words.inside}/>}
      </SuggestionCard>
      {row.ticked && row.dose && <div className="supplement-ticked">
        {actions.dose(row)}
        <WhichOne key={row.savedName ?? ''} row={row} words={words} onName={name => actions.rename(row, name)}/>
      </div>}
    </div>
  );
}

/** The list's rows, then the "Not in the capsules" group while it shows. */
export function SuggestedSupplements({ list, actions }: { list: ShownSupplements; actions: SuggestedRowActions }) {
  const rows = (shown: ShownSupplementRow[]) => (
    <div className="suggestion-card suggestion-card--calm supplement-list">
      {shown.map(row => <SuggestedRow key={row.key} row={row} words={list.words} actions={actions}/>)}
    </div>
  );
  return <>
    {list.rows.length > 0 && rows(list.rows)}
    {list.group && <>
      <h4 className="mh-group-label">{list.group.title}</h4>
      {rows(list.group.rows)}
    </>}
  </>;
}
