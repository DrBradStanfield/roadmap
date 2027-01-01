import { createHash, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { expect, it } from 'vitest';

const repo = join(__dirname, '../../..');
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const domain = 'health-roadmap-engine-manifest/v1\n';
const bridge = hash(readFileSync(join(repo, 'ios/engine/bridge-contract.json'))).slice(0, 16);
const bundle = 'test';
const version = 202701010000;
const now = '2027-01-01T00:00:00Z';
const manifest = {
  appId: 'com.drstanfield.healthroadmap', bridge, channel: 'production', format: 1, issuedAt: now,
  keyId: 'test', minAppBuild: 22, minVersion: 202612312359, notAfter: '2027-01-31T00:00:00Z',
  schemaVersion: 5, sha256: hash(bundle), size: bundle.length, version,
};

function ed25519(key: string) {
  return createPublicKey({
    type: 'spki', format: 'der',
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key, 'base64')]),
  });
}

const fixture = join(__dirname, '__fixtures__/engine-update-cases.json');
const signed: { publicKey: string; vectors: { signature: string }[] } = JSON.parse(readFileSync(fixture, 'utf8'));

function vector(edit: Partial<typeof manifest>, accepted = false, change = (s: string) => s, prefix = domain) {
  return { bytes: change(JSON.stringify({ ...manifest, ...edit })), accepted, prefix };
}

const cases = [
  vector({}, true), vector({ format: 2 }), vector({ appId: 'other' }), vector({ bridge: 'other' }),
  vector({ channel: 'other' }), vector({ keyId: 'daily' }), vector({ minAppBuild: 23 }),
  vector({ schemaVersion: 6 }), vector({ minVersion: version + 1 }), vector({ notAfter: now }),
  vector({ issuedAt: '2027-01-03T00:00:01Z' }), vector({ version: 202701030001 }),
  vector({ version: 202701030000, minVersion: version }, true), vector({ version: 202701012400 }),
  vector({ size: 0 }), vector({ size: 8388609 }), vector({ size: 8388608 }, true),
  vector({ sha256: manifest.sha256.toUpperCase() }), vector({}, false, s => s + ' '),
  vector({}, false, s => s.replace('{', '{"format":1,')), vector({}, false, s => s.replace('{', '{"extra":1,')),
  vector({}, false, s => s, ''),
];

const stages = [
  [0, 0, 0], [version, 0, 0], [0, version, 0], [0, 0, version + 1], [0, 0, version],
].map(([bundled, high, floor]) => {
  const stage = version > Math.max(bundled, high) && version >= floor;
  return { bundled, high, floor, stage, nextFloor: stage ? Math.max(floor, manifest.minVersion) : floor };
});

// Launch versions are offsets in days from the bundled engine.
function launch(event: string, proven: number[], trying = 0, bad: number[] = [], floor = 0, running = trying) {
  const staged = [4, 3, 2, 1, 0];
  let kept = staged, chosen = 0, next = trying, failed = bad, passed = proven;
  if (event === 'confirm' && running === trying && trying) {
    next = 0;
    passed = [...proven, trying];
    const fallback = staged.find(v => v < trying && proven.includes(v) && !bad.includes(v));
    if (fallback) kept = staged.filter(v => v >= fallback);
  } else if (event !== 'confirm') {
    passed = proven.filter(v => v > 0);
    if (event !== 'background' && trying) {
      failed = [...bad, trying];
      next = 0;
    }
    kept = staged.filter(v => v > 0 && v >= floor && !failed.includes(v));
    if (event === 'refused') {
      failed = [...failed, kept[0]];
      kept = kept.slice(1);
    }
    if (event !== 'unreadable') chosen = kept.find(v => event !== 'background' || passed.includes(v)) ?? 0;
    if (chosen && !proven.includes(chosen)) next = chosen;
  }
  return { event, running, staged, proven, trying, bad, floor, kept, chosen, next, failed, passed };
}

const launches = [
  launch('foreground', []), launch('foreground', [3], 4), launch('background', [2], 4),
  launch('background', []), launch('foreground', [3], 0, [4], 4), launch('foreground', [4]),
  launch('foreground', [0, 2], 0, [], 4), launch('background', [0, 2]),
  launch('refused', []), launch('refused', [3, 4]), launch('unreadable', [2]),
  launch('confirm', [], 4, [], 0, 3), launch('confirm', [1, 2], 3), launch('confirm', [], 2), launch('confirm', [1, 2, 3], 4, [3]),
];
const checkSeconds = 5 * 60;
const quietMillis = 20_000;
const maxMinutes = 360;
const pullMillis = 30_000;
const checks = [false, true].flatMap(failed => [-1, 0, 299, 300].map(elapsed => ({ elapsed, failed, due: elapsed < 0 || elapsed >= checkSeconds })));

it('US-83 AC12 shares signed decisions with both phones', async () => {
  await expect(`checkSeconds=${checkSeconds}\nquietMillis=${quietMillis}\nmaxMinutes=${maxMinutes}\npullMillis=${pullMillis}\n`).toMatchFileSnapshot('./__fixtures__/engine-update.properties');
  const fresh = process.env.RESIGN_ENGINE_CASES === '1' ? generateKeyPairSync('ed25519') : undefined;
  const publicKey = fresh ? fresh.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64') : signed.publicKey;
  const pin = ed25519(publicKey);
  const vectors = cases.map(({ bytes, accepted, prefix }, index) => {
    const signature = fresh ? sign(null, Buffer.from(prefix + bytes), fresh.privateKey).toString('base64') : signed.vectors[index].signature;
    expect(verify(null, Buffer.from(prefix + bytes), pin, Buffer.from(signature, 'base64'))).toBe(true);
    return { bytes, signature, accepted };
  });
  const table = { now, publicKey, bundle, vectors, stages, launches, checks };
  await expect(JSON.stringify(table, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/engine-update-cases.json');
});

const releases = join(repo, 'ios/engine-release');
const folders = readdirSync(releases).filter(name => /^bridge-[0-9a-f]{16}$/.test(name));

it('has a signed release to check', () => expect(folders.length).toBeGreaterThan(0));

it.each(folders)('%s verifies with its repository pin', folder => {
  const file = (name: string) => readFileSync(join(releases, folder, name));
  const bytes = file('manifest.json');
  const release = JSON.parse(bytes.toString());
  expect(release.bridge).toBe(folder.slice('bridge-'.length));
  expect(Number.isSafeInteger(release.schemaVersion)).toBe(true);
  expect(release.schemaVersion).toBeGreaterThan(0);
  const pins = JSON.parse(readFileSync(join(repo, 'ios/engine/signing-keys.json'), 'utf8'));
  const pin = ed25519(pins[release.keyId]);
  expect(verify(null, Buffer.concat([Buffer.from(domain), bytes]), pin, Buffer.from(file('manifest.sig').toString(), 'base64'))).toBe(true);
  const source = file(release.sha256 + '.js');
  expect(source.length).toBe(release.size);
  expect(hash(source)).toBe(release.sha256);
  const context = vm.createContext({});
  vm.runInContext(source.toString(), context);
  expect(context.HealthEngine.schemaVersion).toBe(release.schemaVersion);
});

it('both ports pin the committed table', () => {
  const digest = hash(readFileSync(fixture));
  for (const file of [
    'ios/HealthRoadmapTests/EngineUpdateTableTests.swift',
    'android/app/src/test/kotlin/com/drstanfield/healthroadmap/engineupdates/EngineUpdateTest.kt',
  ]) {
    expect(readFileSync(join(repo, file), 'utf8')).toContain(`tableSHA256 = "${digest}"`);
  }
});

it('US-25 AC18 checks the record operations used in quarantine on the signed release for this bridge', () => {
  const dir = join(releases, `bridge-${bridge}`);
  const release = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const context = vm.createContext({ crypto: { randomUUID } });
  vm.runInContext(readFileSync(join(dir, release.sha256 + '.js'), 'utf8'), context);
  const call = (name: string, ...args: unknown[]) => {
    const answer = context.HealthEngine[name](...args);
    expect(answer.ok, name).toBe(true);
    return JSON.parse(answer.value);
  };
  const sample = readFileSync(join(repo, 'ios/HealthRoadmap/App/DemoSample.swift'), 'utf8').split('"""')[1];
  const { meta, profile, measurements } = JSON.parse(sample);
  const time = meta.updatedAt;
  const id = randomUUID();
  const original = call('screenJson', sample, time, id, '{}', false, '', true);
  expect(original.movedRecord === undefined).toBe(true);
  const empty = JSON.stringify(call('newRecordJson', time, id, 'en-US', 'UTC'));
  const { sex, birthYear, birthMonth, heightCm: height } = profile;
  const made = call('applyEditJson', empty, JSON.stringify({ kind: 'profile', sex, birthYear, birthMonth, height }), time, id, '{}').record;
  const screen = call('screenJson', made, time, id, '{}', false, '', true);
  expect(screen.layout && screen.plan.sections && screen.plan.tiles).toBeTruthy();
  expect(call('planJson', made, time, id, '{}')).toBeTruthy();
  type Row = { metricType: string; id: string; recordedAt: string; value: number; status: string };
  const weights = (measurements as Row[]).filter(row => row.metricType === 'weight').sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const edit = { kind: 'correct', id: weights[0].id, value: weights[weights.length - 1].value };
  const corrected = call('applyEditJson', sample, JSON.stringify(edit), time, id, '{}').record;
  const erased = JSON.stringify({ ...JSON.parse(sample), meta: { ...meta, eraseEpoch: 1, erasedAt: time } });
  for (const [a, b] of [[sample, corrected], [corrected, sample]]) {
    const rows: Row[] = call('mergeJson', a, b, time, id).measurements;
    expect(rows.length).toBe(measurements.length + 1);
    expect(rows.find(row => row.id === edit.id)?.status).toBe('entered-in-error');
  }
  for (const [a, b] of [[erased, corrected], [corrected, erased]]) expect(call('mergeJson', a, b, time, id).meta.eraseEpoch).toBe(1);
});
