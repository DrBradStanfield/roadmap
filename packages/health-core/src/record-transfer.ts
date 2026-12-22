/**
 * Device rows survive a cloud erase that never listed them.
 */
import { ROADMAP_FILE_NAME } from './adapter';
import { contextOf, type RecordHost } from './record-host';
import { saveRecordInto } from './record-session';
import { recordSync, ROADMAP_DOC } from './roadmap-doc';

type CloudHost = Extract<RecordHost, { tier: 'cloud' }>;

// An unreadable device copy must never block the connection.
export async function liftDeviceCopy(host: CloudHost): Promise<'lifted' | 'empty' | 'unreadable'> {
  let body: unknown;
  let version: string | null;
  try {
    ({ body, version } = await host.mirror.adapter.read(ROADMAP_FILE_NAME));
  } catch {
    return 'unreadable';
  }
  // Record the lifted revision so the next session merges any copy written after this read.
  if (body == null) {
    host.mirror.lifted?.set('');
    return 'empty';
  }
  try {
    const { verified } = await saveRecordInto(host.store, body, contextOf(host));
    if (verified) host.mirror.verified?.(verified.meta.eraseEpoch ?? 0);
  } catch (error) {
    // Keep the device copy pending so later sessions merge it up.
    host.mirror.pending.set();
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
