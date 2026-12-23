// US-81: every read and write the iPhone makes of the person's own apple-health.json.
import { eraseAppleHealth } from '../../packages/health-core/src/apple-health-erase';
import {
  appleHealthSpec, emptied, takeOver, turnOffSpec, turnOn, writeDaysSpec, type AppleHealthFile, type Readings,
} from '../../packages/health-core/src/apple-health-file';
import { StorageError, type StorageAdapter } from '../../packages/health-core/src/adapter';
import { eraseLater } from '../../packages/health-core/src/erase-identity';
import { APPLE_HEALTH_WARNING } from '../../packages/health-core/src/erase-outcome';
import { SyncManager, type DocumentSpec } from '../../packages/health-core/src/sync-manager';
import * as z from '../../packages/health-core/src/zod';
import { NOT_OPEN, open, type Open } from './cloud';
import { cloudFailure } from './cloud-adapters';
import type { AppleHealthDaysAnswer } from './contract-apple-health-days';
import { CloudFailure } from './failure';

const erase = z.string();
const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('status'), erase }),
  z.strictObject({ kind: z.literal('turnOn'), erase }),
  z.strictObject({ kind: z.literal('takeOver'), erase, today: z.iso.date() }),
  z.strictObject({ kind: z.literal('save'), erase, now: z.iso.datetime({ offset: true }), readings: z.custom<Readings>() }),
  z.strictObject({ kind: z.literal('turnOff'), erase }),
  z.strictObject({ kind: z.literal('erase') }),
]);
type Request = z.infer<typeof requestSchema>;
type Sharing = Exclude<AppleHealthDaysAnswer['kind'], 'erased'>;

const RECORD_CHANGED = { kind: 'recordChanged' } as const;

/** Stops a save before it writes, with the answer the file already gives. */
class Settled extends Error {
  constructor(readonly kind: Sharing) { super(kind); }
}

function sharingOf(file: AppleHealthFile, record: string, device: string): Sharing {
  if (eraseLater(JSON.stringify([file.meta.eraseEpoch, file.meta.erasedAt]), record)) return 'recordChanged';
  return !file.sharing.on ? 'off' : file.sharing.writer === device ? 'mine' : 'other';
}

const content = ({ sharing, days }: AppleHealthFile) => JSON.stringify([sharing, days]);

/** One change from a fresh read on every attempt; `goesOn` names the sharing it may change. */
async function change(at: Open, store: StorageAdapter, record: string, goesOn: readonly Sharing[], spec: DocumentSpec<AppleHealthFile>): Promise<Sharing> {
  const device = at.host.deviceId();
  const guarded: DocumentSpec<AppleHealthFile> = {
    ...spec,
    merge(local, base, ctx) {
      const joined = appleHealthSpec.merge(local, base, ctx);
      const now = sharingOf(joined, record, device);
      if (!goesOn.includes(now)) throw new Settled(now);
      const next = spec.merge(local, base, ctx);
      if (content(next) === content(joined)) throw new Settled(now);
      return next;
    },
  };
  try {
    const { file } = await new SyncManager(store, device, guarded).save(emptied(record));
    return sharingOf(file, record, device);
  } catch (error) {
    const cause = error instanceof StorageError ? error.cause ?? error : error;
    if (cause instanceof Settled) return cause.kind;
    throw error;
  }
}

const step = (apply: (file: AppleHealthFile) => AppleHealthFile): DocumentSpec<AppleHealthFile> =>
  ({ ...appleHealthSpec, merge: (local, base, ctx) => apply(appleHealthSpec.merge(local, base, ctx)) });

async function turnOffEveryCopy(at: Open, record: string): Promise<Sharing> {
  const kinds: Sharing[] = [];
  for (const copy of await at.host.store.appleHealthCopies()) kinds.push(await change(at, copy, record, ['mine'], turnOffSpec));
  return kinds.find((kind) => kind === 'recordChanged') ?? (kinds.length > 0 && kinds.every((kind) => kind === 'other') ? 'other' : 'off');
}

async function answer(at: Open, request: Request): Promise<AppleHealthDaysAnswer> {
  const { store } = at.host;
  const device = at.host.deviceId();
  if (request.kind === 'erase') return { kind: 'erased', warning: APPLE_HEALTH_WARNING[await eraseAppleHealth(store, at.session.eraseIdentity)] };
  const record = request.erase;
  if (at.session.eraseIdentity !== record) return RECORD_CHANGED;
  const kindOf = async (): Promise<Sharing> => {
    switch (request.kind) {
      case 'status': {
        const file = await new SyncManager(store, device, appleHealthSpec).load();
        return sharingOf(appleHealthSpec.merge(emptied(record), file, { deviceId: device, now: new Date().toISOString() }), record, device);
      }
      case 'turnOn': return change(at, store, record, ['off'], step((file) => turnOn(file, device, record)));
      case 'takeOver': return change(at, store, record, ['other'], step((file) => takeOver(file, device, request.today)));
      case 'save': return change(at, store, record, ['mine'], writeDaysSpec(device, request.readings, request.now));
      case 'turnOff': return turnOffEveryCopy(at, record);
    }
  };
  return { kind: await kindOf() };
}

/** One at a time, so an erase waits for a save already on its way, and a later save meets the erase. */
let queue: Promise<unknown> = Promise.resolve();

export function appleHealthDays(requestText: string): Promise<AppleHealthDaysAnswer> {
  const request = requestSchema.parse(JSON.parse(requestText));
  const at = open;
  const run = queue.then(async () => {
    if (request.kind === 'erase' && (!at || open !== at)) return { kind: 'erased' as const, warning: APPLE_HEALTH_WARNING.unreached };
    if (!at || open !== at) throw new CloudFailure('not-open', NOT_OPEN);
    try {
      return await answer(at, request);
    } catch (error) {
      throw cloudFailure(at.provider, error);
    }
  });
  queue = run.then(() => {}, () => {});
  return run;
}
