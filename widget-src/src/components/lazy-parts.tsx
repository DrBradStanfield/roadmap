/**
 * The plan's parts that stay out of its first load, as HistoryPanel does (US-20 AC9): the upload
 * window and the inline chat, fetched as soon as the page has drawn (both stay mounted, as before,
 * so an upload behind its indicator and a half-typed message survive), and the pop-up chat on its
 * first press. Each is a chunk beside health-plan-v2.js, fetched relative to it, so it works from
 * the Shopify CDN.
 *
 * While a chunk loads, its frame shows "Loading…" in the box the part fills, so nothing moves (the
 * pop-up chat keeps its button instead). A chunk that cannot load shows the tool's own failure words
 * in that frame; a render error inside a loaded part goes up to the tool's boundary, as before.
 */
import { lazy, Suspense, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Sentry } from '../lib/sentry';
import { useIsMobile } from '../lib/useIsMobile';
import { ToolError } from './ErrorBoundary';
import { ColumnHeader } from './ColumnHeader';
import { chatCopy } from './chat-copy';
import type { UploadModal as UploadModalPart } from './UploadModal';
import type { ChatEmbed as ChatEmbedPart } from './ChatEmbed';
import type { ChatSection as ChatSectionPart } from './ChatSection';

export const UPLOAD_TITLE = 'Upload Health Records';

type Frame<P> = ComponentType<P & { children: ReactNode }>;

/** A lazy part; a failed load is reported under the part's own tag and draws its frame round the tool's failure words. */
function part<P extends object>(feature: string, load: () => Promise<ComponentType<P>>, Frame: Frame<P>) {
  return lazy((): Promise<{ default: ComponentType<P> }> => load().then(
    (component) => ({ default: component }),
    (err: unknown) => {
      Sentry.captureException(err, { tags: { feature } });
      return { default: (p: P) => <Frame {...p}><ToolError /></Frame> };
    },
  ));
}

const LOADING = <p className="history-loading" role="status">Loading…</p>;

type UploadProps = ComponentProps<typeof UploadModalPart>;
type EmbedProps = ComponentProps<typeof ChatEmbedPart>;
type SectionProps = ComponentProps<typeof ChatSectionPart>;

/** The upload window's frame, its header and body, around what shows before the window's code is here. */
function UploadFrame({ open, onClose, children }: Pick<UploadProps, 'open' | 'onClose'> & { children: ReactNode }) {
  const isMobile = useIsMobile(768);
  if (!open) return null;
  return createPortal(
    <div className="upload-modal-backdrop" data-clarity-mask="true" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`upload-modal${isMobile ? ' upload-modal--mobile' : ''}`} role="dialog" aria-modal aria-label={UPLOAD_TITLE}>
        <div className="upload-modal-header">
          <h3>{UPLOAD_TITLE}</h3>
          <button className="upload-modal-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="upload-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** The inline chat's column header and card, sized as the chat fills them (the tab switch measures the card). */
function EmbedFrame({ muted, cardRef, children }: Pick<EmbedProps, 'muted' | 'cardRef'> & { children: ReactNode }) {
  const copy = chatCopy();
  return (
    <div className="chat-embed-root no-print" data-clarity-mask="true">
      <ColumnHeader title={copy.heading} muted={muted} />
      <div ref={cardRef} className="chat-embed" role="region" aria-label={copy.label}>{children}</div>
    </div>
  );
}

/** The pop-up chat's panel, with its close button, for a panel whose code could not load. */
function SectionFrame({ onClose, children }: Pick<SectionProps, 'onClose'> & { children: ReactNode }) {
  return (
    <div className="chat-section chat-expanded no-print" role="dialog" aria-label={chatCopy().label} data-clarity-mask="true">
      <div className="chat-header">
        <button className="chat-close-btn" aria-label="Close chat" onClick={onClose}>✕</button>
      </div>
      <div className="chat-body">{children}</div>
    </div>
  );
}

const UploadModal = part<UploadProps>('upload_load', () => import('./UploadModal').then((m) => m.UploadModal), UploadFrame);
const ChatEmbed = part<EmbedProps>('chat_embed_load', () => import('./ChatEmbed').then((m) => m.ChatEmbed), EmbedFrame);
const ChatSection = part<SectionProps>('chat_section_load', () => import('./ChatSection').then((m) => m.ChatSection), SectionFrame);

export function LazyUploadModal(props: UploadProps) {
  return <Suspense fallback={<UploadFrame {...props}>{LOADING}</UploadFrame>}><UploadModal {...props} /></Suspense>;
}

export function LazyChatEmbed(props: EmbedProps) {
  return <Suspense fallback={<EmbedFrame {...props}>{LOADING}</EmbedFrame>}><ChatEmbed {...props} /></Suspense>;
}

/** `loading` stays on screen until the panel is here: the pop-up's "Open chat" button, which the panel
 *  finds as it first draws, to take the focus as a press opened it (US-15 AC12a). */
export function LazyChatSection({ loading, ...props }: SectionProps & { loading: ReactNode }) {
  return <Suspense fallback={loading}><ChatSection {...props} /></Suspense>;
}
