// US-80: the Supplements topic's suggested list, drawn as health-core gives it (supplement-list.ts shownSupplements,
// over the US overlay's menu on the Shopify build). A row is a tick and a card: the tick saves or stops a supplement
// row keyed by the row's key; the card opens the row's explainer, or a product's card. The web decides nothing.
import { useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { tickStep, type ShownSupplementRow, type ShownSupplements, type SupplementProductCard } from '@roadmap/health-core/supplement-list';
import type { Suggestion } from '@roadmap/health-core/types';
import { typedSupplementName } from '@roadmap/health-core/supplement-sheet';
import { OpenEvidenceContext, SuggestionCard } from './PlanCards';
import { trackProductEvent } from '../lib/server-api';
import { onHeaderChange, scrollToTop, stickyTop } from '../lib/reveal';
import { eventProduct, productLinkAllowed } from '@roadmap/health-core/us-products';

/** A product link's click, for a product that sends events: the drink sends none (US-80 AC26). */
function trackClicked(product: string) {
  const word = eventProduct(product);
  if (word) trackProductEvent('us_product_link_clicked', { product: word });
}

/** A photo's address: a plain file name the Shopify build serves beside this bundle (extensions/health-tool-widget/assets),
 *  never a path or another site. The Pages build shows no product, so it ships no photo. */
export function productPhotoUrl(name: string | null): string | null {
  return name && /^[a-z0-9-]+\.(png|jpg)$/.test(name) ? new URL(name, import.meta.url).href : null;
}

/** A product's card body (US-80 AC8, AC19, AC22; owner 2026-12-21 on the screenshots: the photo in line with the
 *  text): the photo on the left with the headline and sub-line beside it (with no headline, the safety text), then the
 *  safety text, the control that adds a row that confirms in its card (AC24), the cited points, lines, its link (only to
 *  a listed host, AC21), then what is inside. Never printed. */
function ProductBody({ product, words, confirm }: { product: SupplementProductCard; words: ShownSupplements['words']; confirm: (() => void) | null }) {
  const photo = productPhotoUrl(product.image);
  const link = product.link && productLinkAllowed(product.link.url, 'web') ? product.link : null;
  const safetyId = useId();
  const safety = product.safety.map((line, i) => <p key={line} id={`${safetyId}${i}`} className="supplement-safety">{line}</p>);
  // What sits beside the photo: the headline and sub-line; with none, the card's short lines (the drink's nutrients,
  // under its warning); with neither, the safety text (Omega-3). The safety text still comes before the points.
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
          {point.sources.length > 0 && <span className="evidence-refs">
            {point.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer">{source.label}</a>)}
          </span>}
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
            </SuggestionCard>
            // A label-only row: nothing to open, so no button and no chevron.
            : <div key={row.title} className="suggestion-subsection">
              <h6 className="suggestion-title supplement-inside-plain">{row.title}</h6>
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
  // The last name sent, so Return then a blur saves once.
  const sent = useRef(row.savedName ?? row.name);
  const show = (el: HTMLInputElement | null) => {
    if (el && document.activeElement !== el) el.value = typed;
  };
  // Saved when the box is left or Return is pressed, as on the iPhone.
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

/** A tick: a 22px box in a 44px target, named by the row's title (`labelledBy`), beside the row's open button, never in it. */
export function SupplementTick({ checked, labelledBy, onChange }: { checked: boolean; labelledBy: string; onChange: (checked: boolean, box: HTMLInputElement) => void }) {
  return <label className="supplement-tick-target">
    <input type="checkbox" className="supplement-tick" checked={checked} aria-labelledby={labelledBy} onChange={e => onChange(e.currentTarget.checked, e.currentTarget)}/>
  </label>;
}

export interface SuggestedRowActions {
  /** Saves a ticked row: its key, name and the dose a new generic row starts with. */
  tick: (row: ShownSupplementRow) => void;
  /** Stops the record row that ticks it (`savedKey`). */
  untick: (row: ShownSupplementRow) => void;
  rename: (row: ShownSupplementRow, name: string) => void;
  /** A ticked generic row's dose controls, today's (SupplementsSection). */
  dose: (row: ShownSupplementRow) => ReactNode;
}

function SuggestedRow({ row, words, actions, level }: { row: ShownSupplementRow; words: ShownSupplements['words']; actions: SuggestedRowActions; level: 4 | 5 }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const openKey = `list:${row.key}`;
  const shared = useContext(OpenEvidenceContext);
  const isOpen = shared ? shared.opened.has(openKey) : true;
  /** Opens the row's card as its title button would (a tick on a row that confirms in its card, US-80 AC24), then puts
   *  the focus on the card's add control, which names the warning it follows. */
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
  // A product opens its card; a generic row opens its explainer. The row's own title is the table's. This list's closed
  // rows carry no "Read before starting": the safety line is read in the open card (owner's ruling 2026-12-21).
  const card: Suggestion = row.card
    ? { ...row.card, title: row.title }
    : { id: `product-${row.key}`, category: 'supplements', priority: 'info', title: row.title, description: '' };
  const product = row.product;
  const stick = () => ref.current?.style.setProperty('--supplement-stick', `${stickyTop()}px`);
  // While open, its title row follows the theme's header, which Dawn hides on the way down and brings back on the way up.
  useEffect(() => (isOpen ? onHeaderChange(stick) : undefined), [isOpen]);
  // An open row's title row sticks under the theme's header, measured as it opens (supplements.css). Closed from
  // there, the row comes back to the top of the screen, not left far above it as its card folds away.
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

/** The list's rows, then, in the same card, the "Not in the capsules" group under its label while it shows. */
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
