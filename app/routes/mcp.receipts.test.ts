import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ROADMAP_FILE_NAME, StorageError } from '../../packages/health-core/src/adapter';
import { buildErasedFile, RECORD_CHANGED_SINCE_ASKED } from '../../packages/health-core/src/erase';
import { MemoryAdapter } from '../../packages/health-core/src/memory-adapter';
import { createCoreRow } from '../../packages/health-core/src/blood-tests';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { audienceFor, hash, sha256Hex } from '../lib/mcp-seal.server';
import { signStep } from '../lib/mcp-step.server';
import { chargeWrites, WRITES_PER_HOUR, claimCode, connectionKey, issueTokens, resetMcpMemory } from '../lib/mcp-grants.server';
import { mcpEndpoint } from '../lib/mcp.server';
import { resetClaimsState, type ClaimsState } from '../lib/single-use-claims.test-helpers';

const warning = vi.hoisted(() => vi.fn());
const event = vi.hoisted(() => vi.fn());
vi.mock('@sentry/react-router', () => ({ captureMessage: warning, captureException: warning }));
vi.mock('../lib/product-events.server', () => ({ recordServerEvent: event }));

const claims = vi.hoisted(() => ({} as { state: ClaimsState }));
vi.mock('../lib/supabase-client.server', async (actual) => {
  const helpers = await import('../lib/single-use-claims.test-helpers');
  claims.state = helpers.newClaimsState();
  return { ...(await actual<object>()), supabaseAdmin: helpers.claimsAdmin(claims.state) };
});

const issuer = 'https://mcp.example.test';
const now = '2026-09-02T10:00:00.000Z';
const later = '2026-09-02T10:00:12.000Z';
const ctx = { deviceId: 'phone', now };
const approval = 'Please save this change';
const profile = { heightCm: 178 };
const rows = {
  sourceFileName: 'labs.pdf', classification: 'lab_report', collectedOn: '2026-08-28',
  values: [{ metric: 'ferritin', printedName: 'Ferritin', value: 210, unit: 'ug/L' }],
};
let adapter: MemoryAdapter;
let access: string;
const record = () => adapter.cloud.files.get(ROADMAP_FILE_NAME)!;
const read = (): RoadmapFile => JSON.parse(record().json);
const store = (file: RoadmapFile) => adapter.write(ROADMAP_FILE_NAME, file, String(record().version));

beforeEach(async () => {
  vi.stubEnv('MCP_ISSUER', issuer);
  vi.stubEnv('MCP_SEAL_KEYS', Buffer.alloc(32, 3).toString('base64'));
  vi.stubEnv('MCP_CLIENT_HMAC_KEY', Buffer.alloc(32, 4).toString('base64'));
  vi.stubEnv('DROPBOX_APP_KEY', 'app-key');
  vi.stubEnv('DROPBOX_APP_SECRET', 'app-secret');
  vi.stubGlobal('fetch', async () => Response.json({ access_token: 'test-token-good', expires_in: 14400 }));
  event.mockClear();
  warning.mockClear();
  resetClaimsState(claims.state);
  resetMcpMemory();
  access = issueTokens('test-client', 'dropbox', { rt: 'test-refresh' }, Date.now()).access_token;
  adapter = new MemoryAdapter();
  const file = createEmptyFile(ctx);
  file.measurements.push(createMeasurement({ id: 'row', metricType: 'ldl', value: 3.2, recordedAt: '2026-08-30', createdAt: now }));
  await adapter.write(ROADMAP_FILE_NAME, file, null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function call(name: string, args: unknown, at = now) {
  const response = await mcpEndpoint(new Request(issuer + '/mcp', {
    method: 'POST', headers: { authorization: 'Bearer ' + access, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }), at, {
    makeAdapter: () => adapter, clock: () => Date.parse(at),
    extract: async () => ({
      classification: 'lab_report', reportDate: rows.collectedOn, values: [],
      additionalValues: [{ name: 'ferritin', value: 210, unit: 'ug/L', referenceLow: 30, referenceHigh: 300 }],
      unrecognized: [], document: null,
    }),
  });
  const { result } = await response.json();
  return { text: result.content[0].text as string, refused: result.isError === true, receipt: (result.structuredContent?.confirm ?? result.structuredContent?.receipt) as string };
}

const commit = (receipt: string, accept = ['c1']) =>
  call('file_results', { commit: { receipt, accept, replace: [], approval } }, later);

it.each([
  ['update_profile', profile],
  ['correct_value', { id: 'row', newValue: 2.8, expectedValue: 3.2 }],
  ['file_results', rows],
  ['import_documents', {}],
] as const)('US-16 AC8 refuses %s after an erase', async (name, args) => {
  if (name === 'import_documents') adapter.cloud.docs.set('labs.pdf', new Blob(['%PDF-1.4\n1 0 obj\nendobj\n']));
  const { receipt } = await call(name, args);
  expect(receipt).toBeTruthy();
  await store(buildErasedFile({ stored: read(), own: read(), device: null, ctx }));
  const before = { ...record() };
  const result = await call(name, name === 'file_results' || name === 'import_documents'
    ? { commit: { receipt, accept: ['c1'], replace: [], approval } }
    : { ...args, confirm: receipt, approval }, later);
  expect(result.refused).toBe(true);
  expect(result.text).toContain(RECORD_CHANGED_SINCE_ASKED);
  expect(record()).toEqual(before);
});

it('US-16 AC8 tags every proposal by connection and checks it with the signing key during rotation', async () => {
  const { receipt } = await call('update_profile', profile);
  expect(receipt).toHaveLength(61);
  const tag = receipt.slice(37);
  expect(tag).toMatch(/^[A-Za-z0-9_-]{24}$/);
  expect((await call('update_profile', { heightCm: 180 })).receipt.slice(37)).toBe(tag);
  const first = { adapter, access };
  adapter = new MemoryAdapter();
  await adapter.write(ROADMAP_FILE_NAME, createEmptyFile(ctx), null);
  access = issueTokens('test-client', 'dropbox', { rt: 'another-refresh' }, Date.now()).access_token;
  expect((await call('update_profile', profile)).receipt.slice(37)).not.toBe(tag);
  ({ adapter, access } = first);
  vi.stubEnv('MCP_SEAL_KEYS', [4, 3].map(n => Buffer.alloc(32, n).toString('base64')).join(','));
  for (const confirm of [receipt.slice(0, 36), receipt.slice(0, -1) + '!']) {
    expect((await call('update_profile', { ...profile, confirm, approval }, later)).refused).toBe(true);
  }
  expect((await call('update_profile', { ...profile, confirm: receipt, approval }, later)).refused).toBe(false);
  expect(read().profile.heightCm).toBe(178);
});

it('US-16 AC8 signs the erase and distinguishes two erases at one epoch', async () => {
  await store(buildErasedFile({ stored: read(), own: read(), device: null, ctx }));
  const { receipt } = await call('update_profile', profile);
  const confirm = (value: string) => call('update_profile', { ...profile, confirm: value, approval }, later);
  expect((await confirm(receipt.slice(0, 36))).text).toContain('does not match');
  const next = read();
  next.meta.erasedAt = later;
  await store(next);
  expect((await confirm(receipt)).text).toContain(RECORD_CHANGED_SINCE_ASKED);
  expect(read().profile.heightCm).toBeUndefined();
  expect((await confirm((await call('update_profile', profile)).receipt)).refused).toBe(false);
  expect(read().profile.heightCm).toBe(178);
});

it('US-35 AC21 rejects an edited erase in a pending file at the MAC check', async () => {
  const { receipt } = await call('file_results', rows);
  const pending = adapter.cloud.files.get('imports/pending-' + receipt + '.json')!;
  const body = JSON.parse(pending.json);
  body.payload.erase = '[1,null]';
  pending.json = JSON.stringify(body);
  expect((await commit(receipt)).text).toContain('not valid for this connection');
  expect(record().version).toBe(1);
});

function expectNoCommit() {
  expect(event).not.toHaveBeenCalledWith('mcp_import', expect.objectContaining({ phase: 'commit' }));
  expect(chargeWrites(connectionKey({ rt: 'test-refresh' }), WRITES_PER_HOUR)).toBeNull();
  resetMcpMemory();
}

it('US-35 AC21 spends a receipt even if the pending file stays in the folder', async () => {
  const { receipt } = await call('file_results', rows);
  adapter.remove = async () => { throw new Error('offline'); };
  expect((await commit(receipt)).refused).toBe(false);
  expect(read().labValues).toContainEqual(expect.objectContaining({ metricName: 'Ferritin', value: 210, source: 'lab_import' }));
  expect(adapter.cloud.files.has('imports/pending-' + receipt + '.json')).toBe(true);
  resetMcpMemory();
  event.mockClear();
  const before = { ...record() };
  const again = await commit(receipt, []);
  expect(again.refused).toBe(true);
  expect(again.text).toContain('already been used');
  expectNoCommit();
  expect(record()).toEqual(before);
});

it('US-32 AC71 warns for each failed claim without the code when the store is unavailable', async () => {
  claims.state.down = 'error';
  expect(await claimCode('test-code')).toBe('unavailable');
  expect(await claimCode('another-code')).toBe('unavailable');
  expect(warning.mock.calls).toEqual(Array(2).fill(['mcp_code: claim store unavailable', { level: 'warning', tags: { feature: 'mcp_code' } }]));
});

it('US-35 AC21 refuses an import while the claim store is unavailable', async () => {
  const { receipt } = await call('file_results', rows);
  resetMcpMemory(); // Isolate the commit from the proposal's charge.
  claims.state.down = 'throw';
  expect((await commit(receipt)).refused).toBe(true);
  expect(record().version).toBe(1);
  expect(warning.mock.calls).toEqual([['mcp_import: claim store unavailable', { level: 'warning', tags: { feature: 'mcp_import' } }]]);
  expect(event).toHaveBeenCalledWith('mcp_tool_call', expect.objectContaining({ reason: 'confirm', confirmReason: 'confirm-unavailable' }));
  expectNoCommit();
  claims.state.down = false;
  expect((await commit(receipt)).refused).toBe(false);
});

it('releases the claim without counting a commit when the allowance is spent', async () => {
  const { receipt } = await call('file_results', rows);
  resetMcpMemory();
  expect(chargeWrites(connectionKey({ rt: 'test-refresh' }), WRITES_PER_HOUR)).toBeNull();
  expect((await commit(receipt)).text).toContain('write allowance');
  expect(event).not.toHaveBeenCalledWith('mcp_import', expect.objectContaining({ phase: 'commit' }));
  resetMcpMemory();
  expect((await commit(receipt)).refused).toBe(false);
});

const saveFailure = (outcome: StorageError['outcome']) =>
  new StorageError('save failed', 'Try a different action.', undefined, undefined, undefined, outcome);

it.each(['refused', 'no-answer'] as const)('US-35 AC21 returns the receipt after %s', async (outcome) => {
  const { receipt } = await call('file_results', rows);
  vi.spyOn(adapter, 'write').mockRejectedValueOnce(saveFailure(outcome));
  expect((await commit(receipt)).text).toBe('save failed. Try a different action. Try the commit again with the same receipt in a minute.');
  expect(record().version).toBe(1);
  expect((await commit(receipt)).refused).toBe(false);
});

it('uses the full-store reason on a 403 without a provider hint', async () => {
  const { receipt } = await call('file_results', rows);
  vi.spyOn(adapter, 'write').mockRejectedValueOnce(new StorageError('write failed', undefined, undefined, 403, 'storage-full', 'refused'));
  expect((await commit(receipt)).text).toBe('Dropbox is full. Nothing was written. Ask the user to free up space. Once that is fixed, the same receipt still works within its original hour.');
});

it.each([
  ['storage-full', 409, 'Dropbox is full', 'Nothing was written. Free up space in Dropbox, then try again.', 'Once that is fixed, the same receipt still works within its original hour.'],
  ['rate-limited', 403, 'Too many requests', 'Wait a minute.', 'Try the commit again with the same receipt in a minute.'],
] as const)('US-35 AC21 keeps the provider advice for %s', async (reason, status, message, hint, retry) => {
  const { receipt } = await call('file_results', rows);
  vi.spyOn(adapter, 'write').mockRejectedValueOnce(new StorageError(message, hint, undefined, status, reason, 'refused'));
  expect((await commit(receipt)).text).toBe(`${message}. ${hint} ${retry}`);
  expect((await commit(receipt)).refused).toBe(false);
});

it.each([
  ['uncertain save', saveFailure('may-have-landed'), false],
  ['unexpected error', new Error('offline'), false],
  ['release rejected', saveFailure('refused'), 'reject'],
  ['release error', saveFailure('refused'), 'error'],
] as const)('US-35 AC21 keeps the receipt spent after %s', async (_, error, failure) => {
  const { receipt } = await call('file_results', rows);
  vi.spyOn(adapter, 'write').mockImplementationOnce(async () => {
    if (failure === 'error') claims.state.down = 'error';
    if (failure === 'reject') claims.state.cleanup = 'reject';
    throw error;
  });
  expect((await commit(receipt)).text).toBe('This receipt has been used. Check the record, then extract again and show the user the fresh candidates.');
  claims.state.down = false;
  expect((await commit(receipt)).text).toContain('already been used');
  expect(event).toHaveBeenCalledWith('mcp_tool_call', expect.objectContaining({ confirmReason: 'confirm-spent' }));
  expect(record().version).toBe(1);
});

it('US-16 AC8 refuses valid signatures without an erase field', async () => {
  const conn = hash(connectionKey({ rt: 'test-refresh' }));
  const audience = audienceFor('test-client');
  const ms = Date.parse(now);
  const issued = (ms / 1000).toString(16);
  const { mac } = signStep('proposal', [issued + '0000', hash('update_profile\n' + JSON.stringify(profile))], conn, audience, ms);
  const confirm = `${issued}-0000-${mac.slice(0, 4)}-${mac.slice(4, 8)}-${mac.slice(8)}`;
  expect((await call('update_profile', { ...profile, confirm, approval }, later)).refused).toBe(true);

  const { receipt } = await call('file_results', rows);
  const pending = adapter.cloud.files.get('imports/pending-' + receipt + '.json')!;
  const body = JSON.parse(pending.json);
  delete body.payload.erase;
  body.mac = signStep('import', [receipt, sha256Hex(JSON.stringify(body.payload))], conn, audience, ms).mac;
  pending.json = JSON.stringify(body);
  expect((await commit(receipt)).text).toBe('That receipt has expired: a pending import waits 60 minutes. Nothing was written. Extract again and show the user the fresh candidates.');
  expect(record().version).toBe(1);
});

it('US-32 AC5b, US-35 AC8a: the answers carry the values; no log, error report or event does', async () => {
  const lines = vi.fn();
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(lines));
  const file = createEmptyFile(ctx);
  file.labValues.push(createCoreRow({ id: 'held', metric: 'ldl', value: 4.3719, comparator: '<', recordedAt: '2026-08-28', createdAt: now }));
  await store(file);
  const report = (value: number, sourceFileName: string) => call('file_results', { ...rows, sourceFileName, values: [{ metric: 'ldl', printedName: 'LDL', value, unit: 'mmol/L' }] });
  const pick = async (receipt: string, ids: object) => (await call('file_results', { commit: { receipt, accept: [], replace: [], approval, ...ids } }, later)).text;

  expect((await call('add_measurement', { metricType: 'ldl', value: 5.9128, recordedAt: '2026-08-28' })).text).toContain('already holds < 4.3719 (about 4.372) mmol/L');
  const fix = { id: 'held', newValue: 5.9128, expectedValue: 4.3719 };
  const proposed = await call('correct_value', fix);
  expect(proposed.text).toContain('Corrected ldl < 4.3719 (about 4.372) → 5.9128 (about 5.913) mmol/L');
  const { receipt } = await report(5.9128, 'labs.pdf');
  vi.spyOn(adapter, 'write').mockRejectedValueOnce(saveFailure('refused'));
  expect(await pick(receipt, { replace: ['c1'] })).toContain('save failed');
  expect(await pick(receipt, { replace: ['c1'] })).toContain('Replaced ldl < 4.3719 (about 4.372) → 5.9128 (about 5.913) mmol/L');
  expect(await pick((await report(4.3719, 'other.pdf')).receipt, { accept: ['c1'] })).toContain('Not filed: the record already holds a different ldl');
  claims.state.down = 'error';
  await call('correct_value', { ...fix, confirm: proposed.receipt, approval }, later);

  for (const spy of spies) spy.mockRestore();
  expect(event).toHaveBeenCalled();
  expect(warning).toHaveBeenCalled();
  const sent = [lines, warning, event].flatMap((sink) => sink.mock.calls.flat()).map((arg) => `${String(arg)} ${JSON.stringify(arg)} ${(arg as Error)?.stack}`).join('\n');
  expect(sent).not.toMatch(/4\.37|5\.91/);
});
