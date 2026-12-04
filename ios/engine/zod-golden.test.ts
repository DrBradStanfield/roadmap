// The engine's parse boundary, pinned before its schemas moved from zod's classic build to its mini
// build (packages/health-core/src/zod-golden.test.ts holds the shared schemas): the contract's wire
// types and every door's argument check, the forms' supplement check, and the upload doors' reads.
// Rewrite the golden only for a deliberate change: ZOD_GOLDEN_WRITE=1 npx vitest run <this file>.
import { afterAll, beforeAll, describe, it, vi } from 'vitest';
import { callResult, checkGolden, sampleSeeds, schemaTarget, type Schema, type Target } from '../../packages/health-core/src/zod-golden.test-helpers';
import { zod3Message } from '../../packages/health-core/src/validation';
import { UPLOAD_EVENT, UPLOAD_STATE } from '../../packages/health-core/src/upload-schema';
import { initialUpload } from '../../packages/health-core/src/upload-flow';
import {
  answerOf, checkArgs, CHAT_EDIT, CLOUD_REASON, CONVERSION, DOORS, EDIT, EDIT_OUTCOME, FAILED_REASON, FAILURE, FORM_EDIT,
  PRESSURE_EDIT, REFUSAL_REASON, type DoorName,
} from './contract';
import * as wire from './contract-wire';
import { supplementCheck } from './my-data-forms';
import { readState, uploadStart, uploadStep } from './upload-doors';

const NOW = '2026-06-15T12:00:00.000Z';
const run = (fn: (x: never) => unknown, seeds: unknown[]): Target => ({ seeds: () => seeds, run: (x) => callResult(() => fn(x as never)) });
const obj = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/** Each door's arguments, one seed of samples per door; the run checks them as the door's first line does. */
const doorTargets = Object.fromEntries(Object.entries(DOORS).map(([name, door]) => {
  const types = [...door.args, ...('optionalArgs' in door ? door.optionalArgs ?? [] : [])].map(([, type]) => type);
  // Keyed by position, so a deleted argument leaves a gap rather than shifting the rest.
  const seed = Object.fromEntries(types.map((t, i) => [i, sampleSeeds(t)[0]]));
  return [`checkArgs.${name}`, run((values: unknown) => {
    checkArgs(name as DoorName, Array.from(types, (_, i) => obj(values)[i]));
    return 'accepted';
  }, [seed])];
}));

/** The phone's states: no reader (upload-doors.ts PHONE_STATE). */
const phoneStates = () => sampleSeeds(UPLOAD_STATE).map((s) => { const { reader: _, ...rest } = obj(s); return rest; });
/** The wire's events (upload-doors.ts WIRE_EVENT): health-core's, less what only the engine knows, plus the phone's own. */
function wireEvents(): unknown[] {
  const out: unknown[] = [];
  for (const raw of sampleSeeds(UPLOAD_EVENT)) {
    const e = { ...obj(raw) };
    if (e.type === 'hashed') delete e.known;
    if (e.type === 'answered') delete e.legacy;
    if (e.type === 'saveStarted') delete e.erase;
    if (e.type === 'chose') e.change = { tick: 'ldlC', on: true };
    if (e.type === 'sendFailed') {
      const { failure: _f, detail: _d, ...rest } = e;
      for (const local of [{ kind: 'cannotAttest' }, { kind: 'attestFailed', stage: 'register', code: 'e1' }, { kind: 'refused', status: 429, message: 'Too many' },
        { kind: 'badAnswer' }, { kind: 'timeout' }]) out.push({ ...rest, status: 500, body: '{}', contentType: 'application/json', local });
      continue;
    }
    out.push(e);
  }
  out.push({ type: 'streamEnded', run: 1, id: 'f1', line: '{"status":200,"body":{}}', now: NOW });
  return out;
}
const PHONE_START = JSON.stringify(initialUpload('phone'));

const targets: Record<string, Target> = {
  PRESSURE_EDIT: schemaTarget(PRESSURE_EDIT),
  FORM_EDIT: schemaTarget(FORM_EDIT),
  CHAT_EDIT: schemaTarget(CHAT_EDIT),
  EDIT: schemaTarget(EDIT),
  EDIT_OUTCOME: schemaTarget(EDIT_OUTCOME),
  CONVERSION: schemaTarget(CONVERSION),
  REFUSAL_REASON: schemaTarget(REFUSAL_REASON),
  CLOUD_REASON: schemaTarget(CLOUD_REASON),
  FAILED_REASON: schemaTarget(FAILED_REASON),
  FAILURE: schemaTarget(FAILURE),
  'answerOf(text)': schemaTarget(answerOf(wire.text)),
  ...Object.fromEntries(Object.entries(wire).filter(([, v]) => typeof v === 'object').map(([k, v]) => [`wire.${k}`, schemaTarget(v as Schema)])),
  ...doorTargets,
  'supplementCheck(none)': schemaTarget(supplementCheck(undefined, 'Fish oil'), { error: zod3Message }),
  'supplementCheck(held, renamed)': schemaTarget(supplementCheck({ supplementName: 'Fish oil' }, 'Krill oil'), { error: zod3Message }),
  'supplementCheck(held, same)': schemaTarget(supplementCheck({ supplementName: 'Fish oil' }, 'Fish oil'), { error: zod3Message }),
  uploadStart: run((name: string) => uploadStart(name), ['phone', 'web']),
  readState: { schema: UPLOAD_STATE, seeds: phoneStates, run: (x) => callResult(() => readState(JSON.stringify(x))) },
  // The wire's events are health-core's with a few changes (wireEvents): its schema still bounds each field.
  uploadStep: { schema: UPLOAD_EVENT, seeds: wireEvents, run: (x) => callResult(() => uploadStep(PHONE_START, JSON.stringify(x), '', 'device-1')) },
};

describe('zod build change: the engine parse boundary behaves as before (golden from the classic build)', () => {
  beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
  afterAll(() => { vi.useRealTimers(); });
  it('every target accepts, refuses and returns exactly what the golden holds', async () => {
    await checkGolden(new URL('./__fixtures__/zod-golden.json', import.meta.url).pathname, targets);
  }, 120_000);
});
