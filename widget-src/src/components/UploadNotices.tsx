import { FILE_NOTICE_TEXT, KEY_TEXT } from '@roadmap/health-core/upload-text';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { shortName, type FileNotice, type FileNoticeReason } from '../lib/upload-pipeline';

const BYOK_NOTICE_TEXT: Partial<Record<FileNoticeReason, string>> = { serverError: KEY_TEXT.unread };

function noticeText({ reason, text }: FileNotice & { reason: Exclude<FileNoticeReason, 'valuesDropped'> }): string {
  return text || (!SHOPIFY_SURFACE && BYOK_NOTICE_TEXT[reason]) || FILE_NOTICE_TEXT[reason];
}

const noticeName = (name: string, notices: FileNotice[]) =>
  notices.some(n => n.name !== name && shortName(n.name) === shortName(name)) ? name : shortName(name);

export function FileNotices({ notices: all }: { notices: FileNotice[] }) {
  // Dropped values count toward `upload_outcome`. The review lists them under "Not saved".
  const notices = all.filter((n): n is FileNotice & { reason: Exclude<FileNoticeReason, 'valuesDropped'> } => n.reason !== 'valuesDropped');
  if (notices.length === 0) return null;
  return (
    <div className="upload-file-notices">
      <p className="upload-file-notices-title">Check these files:</p>
      <ul aria-label="Files to check">
        {notices.map((n, i) => (
          <li key={i}><span className="upload-file-notice-name">{noticeName(n.name, notices)}</span> {noticeText(n)}</li>
        ))}
      </ul>
    </div>
  );
}
