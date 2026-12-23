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
  const enabled = 'book' in s;
  const backlog = s.phase === 'idle' ? s.book.entries.filter(e => e.status === 'backlog').map(e => e.file.name) : [];
  const count = s.phase === 'waiting' ? waiting(s.book).reduce((sum, { result: { extraction } }) =>
    sum + (extraction.classification === 'lab_report' ? Math.max(1, offeredValues(extraction).length) : 1), 0) : 0;
  return {
    consent: s.phase === 'off' ? consent : null,
    settings: { label: 'Dropbox Inbox', action: enabled ? 'Turn off' : consent.accept },
    progress: s.phase === 'initial' || s.phase === 'listing' ? 'Checking your Inbox…'
      : s.phase === 'checking' || s.phase === 'claiming' || s.phase === 'sending' ? 'Reading files from your Inbox…'
      : s.phase === 'saving' || s.phase === 'keeping' ? 'Saving results…' : null,
    results: count ? { count, label: count === 1 ? '1 new result' : count + ' new results' } : null,
    backlog: backlog.length ? { files: backlog, count: backlog.length,
      label: backlog.length === 1 ? 'Read 1 file' : 'Read all ' + backlog.length + ' files' } : null,
    notice: s.phase === 'notice' ? { action: 'OK', text: s.reason === 'changed'
      ? s.name + ' has changed. No results were saved.' : "We couldn't read " + s.name + '.' } : null,
  };
}
