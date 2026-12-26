import { useEffect, useId, useRef } from 'react';
import type { UploadView } from '@roadmap/health-core/upload-view';
import { focusDropped } from '../lib/dropped-focus';
import { FileNotices } from './UploadNotices';

type Section<K extends UploadView['sections'][number]['kind']> = Extract<UploadView['sections'][number], { kind: K }>;

export function NotSaved({ section }: { section: Section<'notSaved'> }) {
  const id = useId();
  return (
    <section className="upload-list-not-saved" aria-labelledby={id}>
      <h4 id={id} className="review-check-title">{section.title}</h4>
      <ul>{section.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
      <p className="review-overview-footer">{section.footer}</p>
    </section>
  );
}

// Rows use each file name's id from nameId as their label.
export function Files({ files, failed, retry, nameId }: { files: UploadView['files']; failed: Section<'failed'> | undefined; retry: () => void; nameId: (fileId: string) => string }) {
  const quiet = new Set(files.rows.map((f) => f.status)).size <= 1 && !files.rows.some((f) => f.notFullyRead);
  return (
    <section className={`upload-list-files${quiet ? ' upload-list-files--quiet' : ''}`}>
      <h4 className="review-check-title">{files.row}</h4>
      <ul>
        {files.rows.map((f) => <li key={f.fileId}><span id={nameId(f.fileId)} className="upload-list-file-name">{f.name}</span> <span className="review-overview-footer">{f.status}</span></li>)}
      </ul>
      {failed?.retry && <button type="button" className="review-cancel-btn" onClick={retry}>{failed.retry}</button>}
    </section>
  );
}

// Only include files marked `notFullyRead`, each with the engine's line.
export function Done({ done, label, files, onDone }: {
  done: NonNullable<UploadView['done']>; label: string | undefined; files: Array<{ name: string; line: string }>; onDone: () => void;
}) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (focusDropped(line.current!)) line.current!.focus({ preventScroll: true }); }, []);
  return (
    <div className="upload-list upload-done">
      <div className="upload-done-icon">&#10003;</div>
      <p ref={line} className="upload-done-text" tabIndex={-1}>{done.line}</p>
      {[done.archived, done.unstored, ...done.skipped, ...done.notSaved].filter((l): l is string => !!l).map((line, i) => <p key={i} className="upload-done-skipped">{line}</p>)}
      {/* Keep `text` nonempty or the notice falls back to `openFailed`. */}
      <FileNotices notices={files.map((f) => ({ name: f.name, reason: 'openFailed' as const, text: f.line }))} />
      <button type="button" className="btn-primary upload-done-btn" onClick={onDone}>{label}</button>
    </div>
  );
}
