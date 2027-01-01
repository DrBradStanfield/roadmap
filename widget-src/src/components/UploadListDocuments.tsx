import { useId } from 'react';
import type { DocumentFix } from '@roadmap/health-core/upload-choices';
import type { FitLine, ListPage } from '@roadmap/health-core/upload-list-page';
import { UPLOAD_TEXT } from '@roadmap/health-core/upload-text';
import type { UploadView } from '@roadmap/health-core/upload-view';
import { ListDatePicker } from './UploadListDatePicker';
import { draftKeys, type RowEvents } from './UploadListRow';

export const titleKey = (fileId: string) => `title:${fileId}`;
type Letters = NonNullable<UploadView['documents']>;

function Letter({ d, documents, fileName, title, page, editable, on, fix }: {
  d: Letters['rows'][number]; documents: Letters; fileName: string; title: string; page: ListPage['letters'][number] | undefined; editable: boolean; on: RowEvents; fix: (change: DocumentFix) => void;
}) {
  const id = useId();
  const [fileId, titleId, dateId, hintId] = ['file', 'title', 'date', 'hint'].map((p) => `${id}${p}`);
  const described = page?.line ? `${fileId} ${hintId}` : fileId;
  return (
    <li className="upload-list-document" data-doc={d.fileId} onFocus={() => on.focus(titleKey(d.fileId))}>
      <span id={fileId} className="upload-list-file-name">{fileName}</span>
      <label id={titleId} htmlFor={`${id}input`} className="upload-list-document-label">Document title</label>
      <input
        id={`${id}input`} type="text" className="review-title-input" disabled={!editable} value={title} aria-labelledby={`${titleId} ${fileId}`}
        onChange={(e) => on.type(titleKey(d.fileId), e.target.value, null, null)}
        onBlur={on.commit}
        onKeyDown={draftKeys(on)}
      />
      {documents.kinds && d.kindKey && (
        <select className="review-title-input upload-list-kind" aria-labelledby={fileId} value={d.kindKey} disabled={!editable} onChange={(e) => fix({ kind: e.target.value })}>
          {documents.kinds.map((k) => <option key={k.key} value={k.key}>{k.word}</option>)}
        </select>
      )}
      <span className="upload-list-document-date">
        <span>Date:</span>
        <ListDatePicker
          value={d.day ?? ''} empty={!d.dateKnown} name={UPLOAD_TEXT.documentDate} describedBy={described} disabled={!editable}
          shown={{ id: dateId, text: page?.pickerLine ?? '' }}
          onDay={(day) => fix({ date: day })}
          // Clearing the date marks it unknown.
          onClear={() => fix({ date: null })}
        />
        {d.dateKnown && documents.removeDate && (
          <button type="button" className="upload-list-remove-date" disabled={!editable} onClick={() => fix({ date: null })}>{documents.removeDate}</button>
        )}
      </span>
      {/* Show the reader's Markdown as plain text, never HTML. */}
      {page && <div className="review-document-preview upload-list-letter-text">{page.preview}</div>}
      <Screening page={page} fileId={fileId} editable={editable} fix={fix} hintId={hintId} />
    </li>
  );
}

export function UploadListDocuments({ documents, names, letters, titleOf, editable, on, fix }: {
  documents: Letters;
  letters: ListPage['letters'];
  /** File name by file id. */
  names: ReadonlyMap<string, string>;
  /** Use the draft only while it names this letter. Otherwise use the engine's title. */
  titleOf: (fileId: string, title: string) => string;
  editable: boolean;
  on: RowEvents;
  fix: (fileId: string, change: DocumentFix) => void;
}) {
  return (
    <section className="upload-list-documents">
      <h4 className="review-check-title">{documents.line}</h4>
      <ul>
        {documents.rows.map((d) => (
          <Letter key={d.fileId} d={d} documents={documents} fileName={names.get(d.fileId) ?? ''} title={titleOf(d.fileId, d.title)}
            page={letters.find((l) => l.fileId === d.fileId)}
            editable={editable} on={on} fix={(change) => fix(d.fileId, change)} />
        ))}
      </ul>
    </section>
  );
}

type ScreeningProps = {
  page?: Pick<FitLine, 'screening' | 'line'>; fileId: string; hintId: string;
  editable: boolean; fix: (change: DocumentFix) => void;
};

function Screening({ page, fileId, editable, fix, hintId }: ScreeningProps) {
  const id = useId(), resultId = id + 'label', question = page?.screening?.result;
  const described = page?.line ? `${fileId} ${hintId}` : fileId;
  return (
    <>
      {page?.screening && (
        <label className="review-screening-update">
          <input type="checkbox" checked={page.screening.checked} disabled={!editable || page.screening.disabled} aria-describedby={described} onChange={(e) => fix({ screening: e.target.checked })} />
          <span>{page.screening.lead}<strong>{page.screening.type}</strong>{page.screening.tail}</span>
        </label>
      )}
      {page?.line && <div className="upload-list-result"><p id={hintId}>{page.line}</p></div>}
      {question && (
        <div className="upload-list-result">
          <label id={resultId} htmlFor={`${id}answer`} className="upload-list-document-label">{question.label}</label>
          <select id={`${id}answer`} className="review-title-input upload-list-kind" aria-labelledby={`${resultId} ${fileId}`} aria-describedby={question.hint && hintId + 'result'} value={question.value} disabled={!editable} onChange={(e) => fix({ result: e.target.value })}>
            {question.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {question.hint && <p id={hintId + 'result'}>{question.hint}</p>}
        </div>
      )}
    </>
  );
}

export function FitRow({ row, name, editable, fix }: Pick<ScreeningProps, 'editable' | 'fix'> & { row: FitLine; name: string }) {
  const id = useId();
  return (
    <div className="upload-list-document">
      <span id={id} className="upload-list-file-name">{name}</span>
      {!row.screening && <span><strong>{row.title}</strong> {row.printed}</span>}
      {row.screening && <span className="upload-list-document-date">
        <span>{row.dayLabel}</span>
        <ListDatePicker value={row.day ?? ''} empty={!row.day} name={row.dayLabel ?? ''} describedBy={id} disabled={!editable}
          shown={{ id: id + 'day', text: row.pickerLine ?? '' }} onDay={date => fix({ date })} onClear={() => fix({ date: null })} />
      </span>}
      <Screening page={row} fileId={id} editable={editable} fix={fix} hintId={id + 'hint'} />
    </div>
  );
}
