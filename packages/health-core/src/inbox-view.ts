import { offeredValues } from './import-review';
import { waiting, type InboxState } from './cloud-inbox';

const consent = {
  title: 'Read files from your Inbox?',
  paragraphs: [
    "Files in your Inbox folder go through Dr Brad's server to Anthropic, the company that makes the Claude AI, to be read. We'll do this each time you add one, even if the file belongs to someone else.",
    'You check the results before any are saved. You can turn this off at any time in Settings.',
  ],
  accept: 'Agree', cancel: 'Not now',
};

export function inboxView(s: InboxState, setting?: boolean | null) {
  const checked = setting !== false && s.phase !== 'off' && !(s.phase === 'asking' && s.manual);
  const count = s.phase === 'waiting' ? waiting(s.book).reduce((sum, { result: { extraction } }) =>
    sum + (extraction.classification === 'lab_report' ? Math.max(1, offeredValues(extraction).length) : 1), 0) : 0;
  const view = {
    ask: s.phase === 'asking',
    consent: s.phase === 'asking' ? consent : null,
    picker: checked ? 'You can also put files in the Inbox folder in your Dropbox. We read them the next time you open your health plan.' : null,
    message: s.phase === 'waiting' && s.unavailable ? "We couldn't check your files. Try again."
      : s.phase === 'loadFailed' ? "We couldn't load your Inbox. Try again." : null,
    settings: { label: 'Read new files from your Inbox', checked },
    storageError: s.phase === 'clearFailed' ? "We couldn't clear your Inbox on this device. Try again."
      : s.phase === 'storageError' ? "We couldn't save your Inbox changes on this device. Reopen your health plan." : null,
    limit: 'book' in s && s.book.limitedDay
      ? "Your Inbox has reached today's limit. We'll read the rest when you open this tomorrow." : null,
    progress: s.phase === 'checking' || s.phase === 'sending' ? 'Reading your new files…'
      : s.phase === 'preparing' ? 'Checking your files…' : null,
    results: count ? { count, label: count === 1 ? '1 new result from your Inbox' : count + ' new results from your Inbox' } : null,
    notice: s.phase === 'notice' ? { action: 'OK', text: s.reason === 'changed'
      ? s.name + " changed after we read it, so nothing was saved from it. We'll read it again." : "We couldn't read " + s.name + '.' } : null,
  };
  const { storageError, message, results, notice, limit, progress } = view;
  const error = storageError ?? message;
  type Line = { text: string; label?: string | null; command?: 'open' | 'show' | 'acknowledge' };
  const retry: Line['command'] = s.phase === 'waiting' ? 'show' : s.phase === 'storageError' ? undefined : 'open';
  const line: Line | null = error ? { text: error, command: retry }
    : results ? { text: results.label, label: 'Review', command: 'show' }
    : notice ? { text: notice.text, label: notice.action, command: 'acknowledge' }
    : limit || progress ? { text: (limit ?? progress)! } : null;
  return { ...view, line };
}
