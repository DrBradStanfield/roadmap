import { offeredValues } from './import-review';
import { waiting, type InboxState } from './cloud-inbox';

const consent = {
  title: 'Read new files from your Inbox',
  paragraphs: [
    "We'll make an Inbox folder in your Dropbox. Put a lab report in it, and the next time you open your health plan, we'll read it for you.",
    "Each new file goes through Dr Brad's server to Anthropic, the company that makes the Claude AI, to be read. That means any file in the folder, even one that belongs to someone else.",
    'You check the results before any are added. You can turn this off at any time in Settings.',
  ],
  accept: 'Turn on', cancel: 'Not now',
};

export function inboxView(s: InboxState) {
  const enabled = 'book' in s || s.phase === 'storageError';
  const backlog = s.phase === 'idle' ? s.book.entries.filter(e => e.status === 'backlog').map(e => e.file.name) : [];
  const count = s.phase === 'waiting' ? waiting(s.book).reduce((sum, { result: { extraction } }) =>
    sum + (extraction.classification === 'lab_report' ? Math.max(1, offeredValues(extraction).length) : 1), 0) : 0;
  const view = {
    consent: s.phase === 'off' || s.phase === 'stopped' ? consent : null,
    message: (s.phase === 'waiting' && s.unavailable || s.phase === 'paused') ? "We couldn't check your files. Try again."
      : s.phase === 'loadFailed' ? "We couldn't load your Inbox. Try again." : null,
    settings: { label: consent.title, checked: s.phase === 'loading' || s.phase === 'loadFailed' ? null : enabled },
    storageError: s.phase === 'clearFailed' ? "We couldn't clear your Inbox on this device. Try again."
      : s.phase === 'storageError' ? "We couldn't save your Inbox changes on this device. Reopen your health plan." : null,
    limit: 'book' in s && s.book.kind === 'listed' && s.book.limitedDay
      ? "Your Inbox has reached today's limit. We'll read the rest when you open this tomorrow." : null,
    progress: s.phase === 'initial' ? 'Checking your Inbox…'
      : s.phase === 'checking' || s.phase === 'sending' ? 'Reading your new files…'
      : s.phase === 'preparing' ? 'Checking your files…' : null,
    results: count ? { count, label: count === 1 ? '1 new result from your Inbox' : count + ' new results from your Inbox' } : null,
    backlog: backlog.length ? { files: backlog, count: backlog.length,
      text: backlog.length === 1 ? '1 file was already in your Inbox.' : backlog.length + ' files were already in your Inbox.',
      label: s.phase === 'idle' && s.book.limitedDay ? null : backlog.length === 1 ? 'Read it' : 'Read them' } : null,
    notice: s.phase === 'notice' ? { action: 'OK', text: s.reason === 'changed'
      ? s.name + " changed after we read it, so nothing was saved from it. We'll read it again." : "We couldn't read " + s.name + '.' } : null,
  };
  const { storageError, message, results, notice, backlog: queued, limit, progress } = view;
  const error = storageError ?? message;
  type Line = { text: string; detail?: string; label?: string | null; command?: 'open' | 'show' | 'press' | 'acknowledge' };
  const retry: Line['command'] = s.phase === 'waiting' ? 'show' : s.phase === 'storageError' ? undefined : 'open';
  const line: Line | null = error ? { text: error, command: retry }
    : results ? { text: results.label, label: 'Review', command: 'show' }
    : notice ? { text: notice.text, label: notice.action, command: 'acknowledge' }
    : queued && limit ? { text: queued.text + ' ' + limit }
    : queued ? { text: queued.text, label: queued.label, command: 'press', detail: queued.files.slice(0, 3).join(', ')
      + (queued.count > 3 ? ` and ${queued.count - 3} more` : '') }
    : limit || progress ? { text: (limit ?? progress)! } : null;
  return { ...view, line };
}

export function localInboxView(enabled: boolean): ReturnType<typeof inboxView> {
  if (!enabled) return inboxView({ phase: 'off' });
  const view = inboxView({ phase: 'loading' });
  return { ...view, settings: { ...view.settings, checked: true } };
}
