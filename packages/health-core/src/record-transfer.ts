/**
 * Device rows survive a cloud erase that never listed them.
 */
import { ROADMAP_FILE_NAME, StorageError } from './adapter';
import { rootIdOf, rowRootIds } from './merge';
import { contextOf, type RecordHost } from './record-host';
import { saveRecordInto } from './record-session';
import { visibleContentOf } from './record-session-content';
import { recordSync, ROADMAP_DOC } from './roadmap-doc';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { SyncManager, type DocumentSpec } from './sync-manager';

type CloudHost = Extract<RecordHost, { tier: 'cloud' }>;

const DIFFERENT = 'This account already has a different record.';
const USE_THAT = 'To use that record, export this one first if you want to keep it, then delete this app and install it again.';

export class DifferentRecordError extends Error {
  /** Shown when a switch to another cloud is refused. */
  readonly switchMessage = [DIFFERENT, USE_THAT].join(' ');
  constructor() {
    super([DIFFERENT, 'Nothing was changed.', USE_THAT].join(' '));
  }
}

const EMPTY = visibleContentOf(createEmptyFile({ deviceId: '', now: '' }));

// Every new phone record starts with units the person did not choose. Nothing else is ignored.
function isBlank(file: RoadmapFile): boolean {
  const { unitSystem: _units, ...profile } = file.profile;
  return !file.erasedRows?.ids.length && visibleContentOf({ ...file, profile }) === EMPTY;
}

const rootsOf = (file: RoadmapFile): string[] => [...rowRootIds(file), ...(file.erasedRows?.ids ?? [])].map(rootIdOf);

// Only a shared row proves one record. Imports write the same field clocks into anyone's.
function sameRecord(device: RoadmapFile, account: RoadmapFile): boolean {
  const known = new Set(rootsOf(device));
  return rootsOf(account).some((id) => known.has(id));
}

function neverErased(file: RoadmapFile): boolean {
  return !file.meta.eraseEpoch && !file.meta.erasedAt && !file.erasedRows?.ids.length;
}

export const JOIN_RULES = ['merge', 'same-record', 'never-erased'] as const;
export type JoinRule = typeof JOIN_RULES[number];

// Check the pair again on every retry, against the read that the write is based on.
function guardedDocument(rule: Exclude<JoinRule, 'merge'>): DocumentSpec<RoadmapFile> {
  return {
    ...ROADMAP_DOC,
    merge(device, account, ctx) {
      if (!isBlank(device) && !isBlank(account)) {
        const allowed = rule === 'same-record' ? sameRecord(device, account) : neverErased(device) && neverErased(account);
        if (!allowed) throw new DifferentRecordError();
      }
      return ROADMAP_DOC.merge(device, account, ctx);
    },
  };
}

export async function liftDeviceCopy(host: CloudHost, rule: JoinRule = 'merge'): Promise<'lifted' | 'empty' | 'unreadable'> {
  let body: unknown;
  let version: string | null;
  try {
    ({ body, version } = await host.mirror.adapter.read(ROADMAP_FILE_NAME));
  } catch (error) {
    const notJson = error instanceof StorageError && error.cause instanceof SyntaxError;
    // A later read would join the records unchecked.
    if (rule !== 'merge' && !notJson) throw error;
    return 'unreadable';
  }
  // Record the lifted revision so the next session merges any copy written after this read.
  if (body == null) {
    host.mirror.lifted?.set('');
    return 'empty';
  }
  try {
    const ctx = contextOf(host);
    const { verified } = rule !== 'merge'
      ? await new SyncManager(host.store, ctx.deviceId, guardedDocument(rule), { now: () => ctx.now }).save(ROADMAP_DOC.migrate(body, ctx))
      : await saveRecordInto(host.store, body, ctx);
    if (verified) host.mirror.verified?.(verified.meta.eraseEpoch ?? 0);
  } catch (error) {
    // Keep the device copy pending so later sessions merge it up.
    if (!(error instanceof DifferentRecordError)) host.mirror.pending.set();
    throw error;
  }
  host.mirror.lifted?.set(version ?? '');
  return 'lifted';
}

/** Stop the switch if the cloud read fails. Never write the cloud file here. */
export async function copyCloudDown(host: CloudHost): Promise<void> {
  const { body } = await host.store.read(ROADMAP_FILE_NAME);
  if (body == null) return;
  const ctx = contextOf(host);
  const device = recordSync(host.mirror.adapter, ctx.deviceId, ctx.now);
  await device.save(ROADMAP_DOC.merge(await device.load(), ROADMAP_DOC.migrate(body, ctx), ctx));
}
