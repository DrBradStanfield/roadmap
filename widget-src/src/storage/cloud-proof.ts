import { ROADMAP_FILE_NAME, type StorageAdapter } from '@roadmap/health-core/adapter';
import type { ChatSession } from '@roadmap/health-core/chat-session';
import { eraseIdentityOf, eraseLater } from '@roadmap/health-core/erase-identity';
import { mergeFiles } from '@roadmap/health-core/merge';
import { contextOf, type RecordHost } from '@roadmap/health-core/record-host';
import type { RecordSession } from '@roadmap/health-core/record-session';
import { contentOf, visibleContentOf } from '@roadmap/health-core/record-session-content';
import { ROADMAP_DOC } from '@roadmap/health-core/roadmap-doc';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { heldChatHistory } from '../lib/chat-history-access';
import { DOC_KEY_PREFIX, NAMED_FILE_PREFIX } from '../lib/browser-keys';
import { holdsAnyOf } from '../lib/storage';

const PROOF_LIMIT_MS = 10_000;

/** What the cloud has not shown that it holds: an erase, or anything else. */
export interface Unconfirmed { erase: boolean; changes: boolean }
export interface CloudProof {
  /** Saves this page's record, then reads the cloud again. Null only when the cloud holds everything here. */
  take(): Promise<Unconfirmed | null>;
  /** The answer when nothing is read. */
  unread(): Unconfirmed;
}

/** `lastRead`: the record as the cloud last answered it, unchecked. `chatEraseFailed`: this page's last erase left the chat in the cloud. */
export function cloudProof(session: RecordSession, host: RecordHost, lastRead: () => unknown, chatEraseFailed: () => boolean): CloudProof {
  const ctx = () => contextOf(host);
  const parse = (body: unknown): RoadmapFile => ROADMAP_DOC.migrate(body, ctx());
  const blank = parse(null);
  const isBlank = (file: RoadmapFile) => visibleContentOf({ ...file, meta: blank.meta, reminderOptIn: file.meta.eraseEpoch ? undefined : file.reminderOptIn }) === visibleContentOf(blank);
  const copies = (): RoadmapFile[] => {
    const body = host.deviceRecord?.();
    return body == null ? [session.file] : [session.file, parse(body)];
  };
  const erasedAfter = (cloud: RoadmapFile) => (file: RoadmapFile) => eraseLater(eraseIdentityOf(file), eraseIdentityOf(cloud));
  const erasing = () => session.refuses(session.eraseIdentity); // only a running erase refuses its own
  // Another tab chose another cloud, or another account of this one: what this page's cloud holds proves nothing.
  const moved = () => (host.tier === 'cloud' && host.mirror.stillChosen?.() === false)
    || (host.store as StorageAdapter & { sameAccount?(): boolean }).sameAccount?.() === false;

  const unread = (): Unconfirmed => {
    const readable = <T>(value: () => T, otherwise: T): T => { try { return value(); } catch { return otherwise; } };
    const cloud = host.tier === 'device' ? blank : readable(() => parse(lastRead()), blank); // a fallback page read no cloud
    return { erase: erasing() || chatEraseFailed() || readable(copies, [session.file]).some(erasedAfter(cloud)), changes: true };
  };

  const compare = (record: unknown, chat: unknown, open?: ChatSession | null): Unconfirmed | null => {
    const cloud = parse(record);
    const later = erasedAfter(cloud);
    const holds = contentOf(mergeFiles(cloud, cloud, ctx()));
    const lacking = copies().filter((file) => contentOf(mergeFiles(cloud, file, ctx())) !== holds);
    const chatLacking = open === null || (!!open && !open.heldBy(chat));
    const erase = erasing() || lacking.some(later) || (chatLacking && chatEraseFailed());
    const changes = lacking.some((file) => !isBlank(file) || (!!file.meta.eraseEpoch && !later(file)))
      || (chatLacking && !(erase && open?.listConversations().length === 0))
      || holdsAnyOf([NAMED_FILE_PREFIX, DOC_KEY_PREFIX]); // files no save sends to a cloud
    return erase || changes ? { erase, changes } : null;
  };

  const read = async (): Promise<Unconfirmed | null> => {
    await session.flush().catch(() => undefined); // a refused save shows in the read
    const held = heldChatHistory();
    const chat = held && (await host.store.read('chat-history.json')).body;
    const { body } = await host.store.read(ROADMAP_FILE_NAME);
    const lacks = compare(body, chat, await held);
    return moved() ? unread() : lacks;
  };

  return {
    unread,
    async take() {
      if (host.tier === 'device' || erasing() || moved()) return unread();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<Unconfirmed>((resolve) => { timer = setTimeout(() => resolve(unread()), PROOF_LIMIT_MS); });
      try {
        return await Promise.race([read(), limit]);
      } catch {
        return unread();
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
