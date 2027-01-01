// Never log an Inbox answer. It holds file names and read values.
import { dropboxInbox } from '../../packages/health-core/src/dropbox-inbox';
import { eraseLater } from '../../packages/health-core/src/erase-identity';
import { InboxController } from '../../packages/health-core/src/inbox-controller';
import { inboxRead } from '../../packages/health-core/src/inbox-read';
import type { InboxPorts } from '../../packages/health-core/src/inbox-session';
import { labStreamAnswer } from '../../packages/health-core/src/upload-answer';
import { initialUpload, transition } from '../../packages/health-core/src/upload-flow';
import { requestFlags } from '../../packages/health-core/src/upload-rules';
import { UPLOAD_TEXT } from '../../packages/health-core/src/upload-text';
import * as z from '../../packages/health-core/src/zod';
import { stampProfile } from '../../packages/health-core/src/state-edits';
import { cloudTarget, hides, open, showRecord } from './cloud';
import { accessToken } from './cloud-adapters';
import { checkArgs } from './contract';
import { INBOX_ASK, INBOX_VIEW, type InboxAnswer } from './contract-inbox';
import { ask, clearList, inboxAccount, inboxFolders, installInboxPort, loadList, onInboxEnd, parsed, storeList, type InboxPort } from './inbox-device';
import { LOCAL, readFailure, readState } from './upload-doors';

const pages = z.optional(z.strictObject({ count: z.int().check(z.nonnegative()), truncated: z.boolean() }));
const READ = z.union([
  z.strictObject({ failure: z.literal('unreadable') }),
  z.strictObject({ line: z.nullable(z.string()), pages }),
  z.strictObject({ status: z.nullable(z.int()), body: z.nullable(z.string()), contentType: z.nullable(z.string()), local: z.optional(LOCAL) }),
]);

type Read = Awaited<ReturnType<InboxPorts['read']>>;
function readAnswer(text: string, hidden: () => boolean): Read {
  const answer = parsed(text, READ);
  if ('failure' in answer) return answer;
  const read = 'line' in answer ? { ...labStreamAnswer(answer.line), pages: answer.pages } : readFailure(answer);
  // A busy server answers 503, and a sign-in comes before the file is read. Neither says anything about the file.
  if ('status' in answer && 'failure' in read && read.failure === 'server_error' && (answer.local || answer.status === 503)) return { failure: 'busy' };
  // An app in the background loses its connection, which says nothing about the file.
  return 'failure' in read && read.failure === 'network' && hidden() ? { failure: 'dropped' } : read;
}

const connected = () => open?.provider === 'dropbox';
const live = () => {
  let account: string | null = null;
  try { account = connected() ? inboxAccount() : null; } catch { /* Not known right now, as while a cloud opens. */ }
  return account ? { account, record: open!.session.file } : null;
};

let reads = 0;
/** The check under way, and whether it has named a read yet: once a check, so nobody can count files. */
let check: { readNamed: boolean } | null = null;
/** The review the app shows. `state` goes to the app once. */
let review: { erase: string; state: string | null } | null = null;

const ports: InboxPorts = {
  platform: 'phone', live, now: () => new Date().toISOString(),
  write(inbox, erase) {
    const now = new Date().toISOString(), target = cloudTarget(erase, now);
    if (target.stale() || target.commit(stampProfile(target.file, { inbox }, now))) return false;
    showRecord(open!);
    return true;
  },
  agreed: () => ask({ kind: 'agreed' }, z.strictObject({ agreed: z.boolean() })).agreed,
  usage(name) {
    if (name === 'inbox_read') {
      if (!check || check.readNamed) return;
      check.readNamed = true;
    }
    try { ask({ kind: 'usage', name }); } catch { /* A label that fails must not undo the step it names. */ }
  },
  ...dropboxInbox(live, () => accessToken('dropbox', false), inboxFolders),
  hash: async bytes => ask({ kind: 'hash' }, z.strictObject({ hash: z.string() }), bytes).hash,
  async read(account, file, original, { current, timeoutMs }) {
    if (live()?.account !== account || !current()) return { failure: 'dropped' };
    const id = String(++reads), started = hides;
    const hidden = () => hides !== started || !open?.visible;
    return inboxRead({ current, timeoutMs, hidden }, () => new Promise((resolve, reject) => {
      ask({ kind: 'read', id, name: file.name, timeoutMs, flags: requestFlags('phone') }, undefined, original.bytes, text => {
        try { resolve(readAnswer(text, hidden)); } catch (error) { reject(error); }
      });
    }), () => {
      try { ask({ kind: 'cancelRead', id }); } catch { /* The read is already settled here. */ }
    }).answer;
  },
  async exclusive(work) {
    if (check) return false;
    check = { readNamed: false };
    try { await work(); return true; } finally { check = null; }
  },
  openReview(event, originals) {
    try {
      for (const { id, name } of event.files) {
        const original = originals[id];
        if (original) ask({ kind: 'original', id, name, mimeType: original.mimeType }, undefined, original.bytes);
      }
    } catch {
      ports.discardReview();
      return false;
    }
    review = { erase: event.erase, state: JSON.stringify(transition(initialUpload('phone'), event).state) };
    return true;
  },
  discardReview() {
    review = null;
    try { ask({ kind: 'forget' }); } catch { /* The app that shows the review is gone. */ }
  },
  load: async () => loadList(),
  store: async (book, previous) => storeList(book, previous),
  clear: async consent => clearList(consent),
  revision: () => crypto.randomUUID(),
};

const controller = new InboxController(ports, {
  connected, setting: () => open?.session.file.profile.inbox, identify: async () => inboxAccount(), refresh: () => open!.session.refreshSaved(),
});

function answer(): InboxAnswer {
  const { settings, message, storageError, consent, line, ask, picker } = controller.view;
  return { view: connected() ? { settings, message: storageError ?? message, consent, line, ask, picker } : null, busy: controller.pending };
}

controller.subscribe(() => {
  try { ask({ kind: 'view', answer: answer() }); } catch { /* The next answer carries the same view. */ }
});
onInboxEnd({
  changed: controller.refreshed,
  reviewBefore(erase) {
    if (review && eraseLater(erase, review.erase)) void controller.end('erase');
  },
  erased: () => void controller.end('erase'),
  closed: controller.forget,
});

export function inboxStart(port: InboxPort): string {
  checkArgs('inboxStart', arguments);
  installInboxPort(port);
  return '';
}

function ending({ state, answer }: { state: string; answer: 'closed' | 'declined' }) {
  try {
    const upload = readState(state, true, true);
    if (upload.phase === 'done') return { type: 'saved' as const, outcome: upload.outcome };
  } catch { /* A state nobody can read still ends the review as the person chose. */ }
  return answer;
}

export async function inboxRunJson(request: string): Promise<string> {
  checkArgs('inboxRunJson', arguments);
  const data = parsed(request, INBOX_ASK);
  if (data.kind === 'reviewed') {
    review = null;
    await controller.run(ending(data));
  } else if (data.kind === 'off' && !connected()) {
    clearList(null);
  } else if (connected()) {
    if (data.kind === 'auto') await controller.auto();
    else if (data.kind === 'off') await controller.end('off');
    else await controller.run(data.kind);
  }
  const now = answer();
  if (!review?.state || now.busy) return JSON.stringify(now);
  const { state } = review;
  review.state = null;
  return JSON.stringify({ ...now, review: { state, decline: UPLOAD_TEXT.declineInbox } } satisfies InboxAnswer);
}
