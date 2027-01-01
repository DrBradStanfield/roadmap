import { waiting, type InboxState } from './cloud-inbox';
import { NO_CHOICES } from './upload-choices';
import type { UploadFile } from './upload-flow';

export function inboxReview({ book, originals }: Extract<InboxState, { phase: 'reviewing' }>) {
  const reviews = waiting(book).filter(e => e.sha256 in originals);
  const [first] = reviews;
  if (!first) throw new Error('Review needs a waiting file');
  const files = reviews.map(({ sha256, file, result }): UploadFile => ({
    id: sha256, name: file.name, hash: sha256, bytes: result.bytes, pages: result.pages,
    ...(originals[sha256] === false ? { original: false } : {}),
    status: { s: 'read', extraction: result.extraction, choices: NO_CHOICES },
  }));
  return { type: 'alreadyRead' as const, account: book.account, erase: book.erase, files, now: first.result.at };
}
