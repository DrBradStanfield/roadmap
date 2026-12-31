import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parityFixtures } from './fixtures.mjs';
import { chatContextJson } from './app-doors';
import { buildChatContextJson } from '../../packages/health-core/src/chat-context';
import { createEmptyFile, createLabValue, createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const swift = readCode(join(__dirname, '../HealthRoadmap/Chat/ChatClient.swift'));
const block = swift.slice(swift.indexOf('static let contextKeys'), swift.indexOf(']', swift.indexOf('static let contextKeys')));
// The app filters only top-level keys. A mismatch can silently drop data or let extra keys through.
const allowed = new Set([...block.matchAll(/"(\w+)"/g)].map((m) => m[1]));

// chatContextForServer drops this key and sends labEgfrOutdated for it (US-07 AC39).
const NEVER_SENT = 'highPotassium';

function producible(): Set<string> {
  const types = readCode(join(__dirname, '../../packages/health-core/src/types.ts'));
  const body = types.slice(types.indexOf('export interface HealthInputs {'));
  const fields = [...body.slice(0, body.indexOf('\n}')).matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
  const chat = readCode(join(__dirname, '../../packages/health-core/src/chat-context.ts'));
  const own = chat.slice(chat.indexOf('export type ChatContextPayload'));
  const extras = [...own.slice(0, own.indexOf('};')).matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
  return new Set([...fields, ...extras].filter((key) => key !== NEVER_SENT));
}

describe('chat context allow-list (Codex R3)', () => {
  it('is exactly the keys chatContextOf can produce', () => {
    expect(allowed.size).toBe(26);
    expect([...allowed].sort()).toEqual([...producible()].sort());
  });

  it('covers every key the engine sends for the parity records', () => {
    const sample = JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8'));
    for (const [name, record] of Object.entries(parityFixtures(sample))) {
      const keys = Object.keys(JSON.parse(chatContextJson(JSON.stringify(record), '2026-10-21T12:30:00.000Z', 'ios-test')));
      expect(keys.filter((key) => !allowed.has(key)), name).toEqual([]);
    }
  });
});

it('a high potassium reaches the chat as labEgfrOutdated (US-07 AC39)', () => {
  const at = '2026-10-21T12:30:00.000Z';
  const file = createEmptyFile({ deviceId: 'ios-test', now: at });
  const sent = (value: number) => JSON.parse(chatContextJson(JSON.stringify({ ...file, labValues: [createLabValue({
    id: 'k', metricName: 'Potassium', value, unit: 'mmol/L', recordedAt: at, createdAt: at })] }), at, 'ios-test'));
  expect(sent(5.5)).toMatchObject({ labEgfrOutdated: true });
  expect(sent(5.5)).not.toHaveProperty(NEVER_SENT);
  expect(sent(5.4)).not.toHaveProperty('labEgfrOutdated');
});

// Change the bridge id when adding a top-level key that an older binary would strip.
describe('an older binary never takes an engine whose chat context it would strip', () => {
  const PREVIOUS = {
    bridge: '8dee92d80c028ed3',
    keys: [
      'heightCm', 'weightKg', 'waistCm', 'sex', 'birthYear', 'birthMonth',
      'hba1c', 'ldlC', 'totalCholesterol', 'hdlC', 'triglycerides', 'apoB', 'creatinine', 'psa', 'lpa',
      'systolicBp', 'diastolicBp', 'labEgfr', 'labEgfrDate', 'labEgfrOutdated', 'unitSystem', 'alcohol',
      'medications', 'screenings', 'measurementHistory',
    ],
  };
  const bridge = createHash('sha256').update(readFileSync(join(__dirname, 'bridge-contract.json'))).digest('hex').slice(0, 16);

  it('the engine produces a key the previous binary strips, so the bridge id has moved', () => {
    const stripped = [...producible()].filter((key) => !PREVIOUS.keys.includes(key));
    expect(stripped).toEqual(['limits']);
    expect(bridge).not.toBe(PREVIOUS.bridge);
  });

  it('the contract names the key and the rule, and Swift serves the new bridge', () => {
    const contract = JSON.parse(readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8'));
    expect(contract.doors.chatContextJson.returns).toContain('labEgfrOutdated');
    expect(contract.doors.chatContextJson.returns).toContain('limits');
    expect(contract.doors.chatContextJson.returns).toContain('must not run this engine');
    const release = readCode(join(__dirname, '../HealthRoadmap/Engine/Generated/EngineContract.swift'));
    expect(release).toContain(`static let bridge = "${bridge}"`);
  });
});

// Older binaries forward the newest point's raisedBefore inside measurementHistory unchanged.
describe('the PSA point\'s raisedBefore leaves the phone inside measurementHistory', () => {
  it('raised, then 25 vague results: the engine sets it, the allow-list keeps it, the server gives "Repeat PSA test"', () => {
    const at = '2026-10-21T12:30:00.000Z';
    const f = createEmptyFile({ deviceId: 'ios-test', now: at });
    const days = ['2024-06-01', ...Array.from({ length: 25 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + 7 * i)).toISOString().slice(0, 10))];
    const file: RoadmapFile = {
      ...f,
      profile: { ...f.profile, sex: 'male', heightCm: 178, weightKg: 80, birthYear: 1962, birthMonth: 1 } as RoadmapFile['profile'],
      screenings: { ...f.screenings, prostateDiscussion: 'elected_not_to' } as RoadmapFile['screenings'],
      measurements: days.map((day, i) => createMeasurement({
        id: `p${i}`, metricType: 'psa', value: i === 0 ? 4.5 : 5, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`,
        ...(i > 0 && { comparator: '<' as const }),
      })),
    };
    const context = JSON.parse(chatContextJson(JSON.stringify(file), at, 'ios-test'));
    const sent = Object.fromEntries(Object.entries(context).filter(([key]) => allowed.has(key)));
    const series = (sent.measurementHistory as { psa: Array<Record<string, unknown>> }).psa;
    expect(series.at(-1)).toEqual({ date: days.at(-1), value: 5, comparator: '<', raisedBefore: true });
    expect(JSON.stringify(sent)).not.toContain('2024-06-01');
    const ids = (JSON.parse(buildChatContextJson(sent)!).currentSuggestions as Array<{ id: string }>).map((s) => s.id);
    expect(ids.filter((id) => id.startsWith('screening-prostate'))).toEqual(['screening-prostate-repeat']);
  });
});
