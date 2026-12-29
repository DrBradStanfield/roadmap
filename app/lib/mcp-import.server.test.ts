/**
 * US-35 · the hosted half of `import_documents`, piece by piece.
 *
 * What is pinned here: the type of a file is its bytes (AC4), a ZIP is opened
 * under caps that a bomb cannot talk its way past (AC5), and a receipt is a
 * plain UUID whose pending file carries a MAC bound to one connection, failing
 * closed on any tamper (AC7). The whole flow over a folder is `mcp.hosted.test.ts`.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
vi.mock('./single-use-claims.server', () => ({ claimSingleUse: async () => 'claimed' }));
vi.mock('./product-events.server', async (importOriginal) => {
  const original = await importOriginal<typeof import('./product-events.server')>();
  return { ...original, recordServerEvent: vi.fn(async () => {}) };
});
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
import * as Sentry from '@sentry/react-router';
import { recordServerEvent } from './product-events.server';
import {
  type Extractor, hostedImporter,
  MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ZIP_BYTES,
  MAX_ZIP_ENTRIES,
  MCP_IMPORT_BUDGET_MS,
  sniff,
  unzip,
  zipRefusal,
} from './mcp-import.server';
import { ExtractionStopError } from './anthropic.server';
import { resourceUrl } from './mcp-config.server';
import { chargeWrites, connectionKey, IMPORT_FILES_PER_DAY, importFiles, resetMcpMemory, WRITES_PER_HOUR } from './mcp-grants.server';
import { seal } from './mcp-seal.server';
import { machineFiles } from './rate-limiter';
import { OUTPUTS, runToolOverSync } from '../../packages/health-core/src/mcp-tools';
import { MAX_IMPORT_FILES_PER_CALL, MAX_RECEIPT_LENGTH } from '../../packages/health-core/src/mcp-tool-contract';
import { type ImportPayload } from '../../packages/health-core/src/mcp-import';
import { recordSync } from '../../packages/health-core/src/roadmap-doc';
import { IMPORT_REFUSALS, importHint } from '../../packages/health-core/src/import-hints';
import { ROADMAP_FILE_NAME, StorageError } from '../../packages/health-core/src/adapter';
import { MemoryAdapter, MemoryCloud } from '../../packages/health-core/src/memory-adapter';
import { createEmptyFile } from '../../packages/health-core/src/roadmap-file';
import { MAX_FILE_NAME_LENGTH, zipMemberName } from '../../packages/health-core/src/lab-extraction';

/** The user's own words, quoted in every commit (US-35 AC7, 2026-10-07). */
const APPROVED = 'Yes, file them';
/** Eleven seconds after every block's NOW: past a receipt's pause (US-35 AC19). */
const AFTER_PAUSE = '2026-09-02T10:00:11.000Z';
/** The clock a receipt is signed by: every block's NOW (US-35 AC19). */
const CLOCK = () => Date.parse('2026-09-02T10:00:00.000Z');
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj\nendobj\n');
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

beforeEach(() => {
  process.env.MCP_SEAL_KEYS = Buffer.alloc(32, 7).toString('base64');
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.MCP_SEAL_KEYS;
});

describe('US-35 AC4 — type by magic bytes, never by name or declared mime', () => {
  it('names PDF, ZIP, JPEG and PNG, and nothing else', async () => {
    expect(sniff(PDF)).toBe('application/pdf');
    expect(sniff(new Uint8Array(await new JSZip().file('a.pdf', PDF).generateAsync({ type: 'uint8array' })))).toBe('application/zip');
    expect(sniff(JPEG)).toBe('image/jpeg');
    expect(sniff(PNG)).toBe('image/png');
    expect(sniff(new TextEncoder().encode('hello'))).toBeNull();
    expect(sniff(new Uint8Array(0))).toBeNull();
  });
});

describe('US-35 AC5 — a ZIP is opened under caps, by position, with a counted inflate', () => {
  async function zipOf(files: Record<string, Uint8Array | string>): Promise<Uint8Array> {
    const zip = new JSZip();
    for (const [name, content] of Object.entries(files)) zip.file(name, content);
    return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
  }

  it('keeps importable entries with their bytes and sniffed type, drops junk silently, names a nested zip', async () => {
    const bytes = await zipOf({
      'Blood tests/lipids.pdf': PDF,
      'scan.jpg': JPEG,
      '__MACOSX/._lipids.pdf': PDF,
      '.DS_Store': 'junk',
      'notes.txt': 'not a lab file',
      'inner.zip': await zipOf({ 'x.pdf': PDF }),
      'renamed.pdf': new TextEncoder().encode('plain text wearing a pdf name'),
    });
    const { entries, skipped } = await unzip(bytes);
    expect(entries.map((e) => [e.name, e.mimeType])).toEqual([
      ['Blood tests/lipids.pdf', 'application/pdf'],
      ['scan.jpg', 'image/jpeg'],
    ]);
    expect(skipped).toEqual([
      { name: 'inner.zip', reason: 'nested_zip' },
      { name: 'renamed.pdf', reason: 'unsupported' },
    ]);
  });

  it('takes at most MAX_IMPORT_FILES_PER_CALL entries and names the rest too_many', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < MAX_IMPORT_FILES_PER_CALL + 2; i++) files[`f${String(i).padStart(2, '0')}.pdf`] = PDF;
    const { entries, skipped } = await unzip(await zipOf(files));
    expect(entries).toHaveLength(MAX_IMPORT_FILES_PER_CALL);
    expect(skipped.map((s) => s.reason)).toEqual(['too_many', 'too_many']);
  });

  it('counts every importable member it opens, kept or not, so oversized members cannot keep it inflating (GHSA-c7rw-h6xq-w2r6)', async () => {
    // Deflate the 5 MB member once: JSZip copies a loaded member's compressed
    // bytes as they are when the method matches, so the 25 copies cost nothing.
    const once = await JSZip.loadAsync(await zipOf({ big: new Uint8Array(MAX_IMPORT_FILE_BYTES + 1) }));
    const big = (once.file('big') as unknown as { _data: Uint8Array })._data;
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < MAX_IMPORT_FILES_PER_CALL + 5; i++) files[`big${String(i).padStart(2, '0')}.pdf`] = big;
    files['zz-ok.pdf'] = PDF;
    const { entries, skipped, more } = await unzip(await zipOf(files));
    expect(entries).toEqual([]);
    expect(skipped.map((s) => s.reason)).toEqual(Array(MAX_IMPORT_FILES_PER_CALL).fill('too_large'));
    // The five oversized past the twentieth and the PDF are counted, not named (AC5b).
    expect(more).toEqual([{ reason: 'too_many', count: 6 }]);
  });

  it('shares one opened-member budget across every ZIP in a call; a ZIP the budget cut short is deferred, one over its own cap is not (AC5b)', async () => {
    const files = (n: number, prefix: string) => {
      const out: Record<string, Uint8Array> = {};
      for (let i = 0; i < n; i++) out[`${prefix}${String(i).padStart(2, '0')}.pdf`] = PDF;
      return out;
    };
    const budget = { left: MAX_IMPORT_FILES_PER_CALL };
    const first = await unzip(await zipOf(files(15, 'a')), budget);
    const second = await unzip(await zipOf(files(10, 'b')), budget);
    expect(first.entries).toHaveLength(15);
    expect(first.deferred).toBe(false);
    expect(second.entries.map((e) => e.name)).toEqual(['b00.pdf', 'b01.pdf', 'b02.pdf', 'b03.pdf', 'b04.pdf']);
    expect(second.skipped.map((s) => s.reason)).toEqual(Array(5).fill('too_many'));
    expect(second.deferred).toBe(true);
    expect(budget.left).toBe(0);
    // Alone, a ZIP past its own twenty is not deferred: asking again opens the same twenty.
    expect((await unzip(await zipOf(files(MAX_IMPORT_FILES_PER_CALL + 1, 'c')))).deferred).toBe(false);
  });

  it('names at most twenty skipped members, then one count per reason for the rest (AC5b)', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 100; i++) files[`f${String(i).padStart(3, '0')}.pdf`] = PDF;
    for (let i = 0; i < 30; i++) files[`z${String(i).padStart(2, '0')}.zip`] = PDF;
    const { entries, skipped, more } = await unzip(await zipOf(files));
    expect(entries).toHaveLength(MAX_IMPORT_FILES_PER_CALL);
    expect(skipped).toHaveLength(20);
    expect(skipped.every((s) => s.reason === 'too_many')).toBe(true);
    expect(more).toEqual([{ reason: 'too_many', count: 60 }, { reason: 'nested_zip', count: 30 }]);
  });

  it('stops inflating an entry past the cap — a bomb never fills memory', async () => {
    // A highly compressible 6 MB entry: declared size is real here, and the
    // inflate is counted regardless of what the directory claims.
    const big = new Uint8Array(MAX_IMPORT_FILE_BYTES + 1024);
    big.set(PDF);
    const { entries, skipped } = await unzip(await zipOf({ 'bomb.pdf': big, 'ok.pdf': PDF }));
    expect(skipped).toEqual([{ name: 'bomb.pdf', reason: 'too_large' }]);
    expect(entries.map((e) => e.name)).toEqual(['ok.pdf']);
  });

  it('strips control characters from an entry name; a name is a label, not a path', async () => {
    const { entries } = await unzip(await zipOf({ 'evil\u0007\u007f.pdf': PDF }));
    expect(entries[0].name).toBe('evil.pdf');
  });
});

describe('US-35 AC7 — the receipt is the pending file’s own UUID, and the MAC in that file binds it to one connection', () => {
  const NOW = '2026-09-02T10:00:00.000Z';
  const PAYLOAD: ImportPayload = { id: '1111aaaa-2222-4333-8444-5555555555bb', route: 'dropbox', createdAt: NOW, candidates: [], documents: [] };
  const PENDING = `imports/pending-${PAYLOAD.id}.json`;
  const file = createEmptyFile({ deviceId: 'test', now: NOW });

  /** The surface for one connection over one in-memory folder — the receipt is minted and opened here and nowhere else. */
  function surfaceFor(rt: string, cloud = new MemoryCloud(), clientId = 'c.test') {
    return hostedImporter({ token: { clientId, provider: 'dropbox', rt, exp: 0 }, adapter: new MemoryAdapter(cloud), client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });
  }
  const deadline = () => Date.now() + MCP_IMPORT_BUDGET_MS;
  async function stashed(surface: ReturnType<typeof surfaceFor>) {
    const answer = await surface.stash(PAYLOAD, deadline(), file);
    if ('refusal' in answer) throw new Error(answer.refusal);
    return answer;
  }
  async function refusalOf(surface: ReturnType<typeof surfaceFor>, receipt: string, now = NOW) {
    const answer = await surface.open({ receipt, accept: [], replace: [], approval: APPROVED }, file, now, deadline());
    return 'refusal' in answer ? answer.refusal : null;
  }
  const pendingOf = (cloud: MemoryCloud) => JSON.parse(cloud.files.get(PENDING)!.json) as Record<string, unknown>;
  const editPending = (cloud: MemoryCloud, edit: (pending: Record<string, unknown>) => unknown) =>
    cloud.files.set(PENDING, { ...cloud.files.get(PENDING)!, json: JSON.stringify(edit(pendingOf(cloud))) });
  /** The whole hourly allowance is still there: nothing was charged. */
  const unchargedOn = (rt: string) => expect(chargeWrites(connectionKey({ rt }), WRITES_PER_HOUR)).toBeNull();

  beforeEach(() => resetMcpMemory());

  it('round-trips: the receipt is the payload id, the file is {v: 2, payload, issued, mac}, and it expires an hour after the extract', async () => {
    const cloud = new MemoryCloud();
    const surface = surfaceFor('connection-a', cloud);
    const { receipt, expiresAt } = await stashed(surface);
    // A plain UUID, nothing encoded: ChatGPT read the old sealed blob as a disguised payload (2026-10-07). The id
    // is readable off the wire on purpose now (the old "not readable" assertion retired): it was never a secret.
    expect(receipt).toBe(PAYLOAD.id);
    expect(receipt.length).toBeLessThanOrEqual(MAX_RECEIPT_LENGTH);
    expect(expiresAt).toBe('2026-09-02T11:00:00.000Z');
    expect(pendingOf(cloud)).toEqual({ v: 2, payload: { ...PAYLOAD, erase: '[0,null]' }, issued: Date.parse(NOW) / 1000, mac: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(await surface.open({ receipt, accept: [], replace: [], approval: APPROVED }, file, AFTER_PAUSE, deadline())).toEqual(PAYLOAD);
    // Still good at the last second of its hour.
    expect(await surface.open({ receipt, accept: [], replace: [], approval: APPROVED }, file, '2026-09-02T11:00:00.000Z', deadline())).toEqual(PAYLOAD);
  });

  it('a receipt naming no pending file is told so in words — committed, discarded or mistyped — and charges nothing', async () => {
    const surface = surfaceFor('connection-a');
    await stashed(surface);
    expect(await refusalOf(surface, '99999999-2222-4333-8444-555555555555')).toBe(
      'That receipt names no pending import: it was committed, discarded or mistyped. This call wrote nothing, but an earlier one may have. Read the record before you propose it again.',
    );
    unchargedOn('connection-a');
  });

  it('refuses anything that is not a lowercase UUID before it reads a file: uppercase, whitespace, a path, an old sealed blob, empty', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    const read = vi.spyOn(adapter, 'read');
    const surface = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });
    await stashed(surface);
    // This replaces the forged seal('import') case, retired 2026-10-07 with the sealed import blob itself: a path
    // never passes the UUID check, and an old blob's wire form is refused here even past the schema.
    const oldBlob = seal('state', { clientId: 'c.test', pad: 'x'.repeat(200) }, { clientId: 'c.test', resource: resourceUrl() });
    for (const receipt of [PAYLOAD.id.toUpperCase(), ` ${PAYLOAD.id}`, `${PAYLOAD.id}\n`, '../health-roadmap', oldBlob, '']) {
      expect(await refusalOf(surface, receipt), JSON.stringify(receipt)).toMatch(/not valid for this connection/);
    }
    expect(read).not.toHaveBeenCalled();
    unchargedOn('connection-a');
  });

  it('fails closed on a tampered payload, issue time or MAC, another connection or another client: not valid, nothing charged, the file kept', async () => {
    const cloud = new MemoryCloud();
    const surface = surfaceFor('connection-a', cloud);
    const { receipt } = await stashed(surface);
    const original = cloud.files.get(PENDING)!;
    const tampers: Array<(p: Record<string, unknown>) => unknown> = [
      (p) => ({ ...p, payload: { ...PAYLOAD, candidates: [{ id: 'c1' }] } }),
      (p) => ({ ...p, issued: (p.issued as number) + 3600 }), // an hour bought by editing the file
      (p) => ({ ...p, mac: (p.mac as string).replace(/^./, (c) => (c === '0' ? '1' : '0')) }),
      (p) => ({ ...p, mac: (p.mac as string).toUpperCase() }),
    ];
    for (const tamper of tampers) {
      editPending(cloud, tamper);
      expect(await refusalOf(surface, receipt), tamper.toString()).toMatch(/not valid for this connection/);
      cloud.files.set(PENDING, original);
    }
    expect(await refusalOf(surfaceFor('connection-b', cloud), receipt)).toMatch(/not valid for this connection/);
    expect(await refusalOf(surfaceFor('connection-a', cloud, 'c.other'), receipt)).toMatch(/not valid for this connection/);
    // `open` never deletes; the file is still there for the honest commit.
    expect(cloud.files.has(PENDING)).toBe(true);
    unchargedOn('connection-a');
    unchargedOn('connection-b');
    resetMcpMemory();
    expect(await surface.open({ receipt, accept: [], replace: [], approval: APPROVED }, file, AFTER_PAUSE, deadline())).toEqual(PAYLOAD);
  });

  it('an hour and a second after the extract it has expired, in its own words', async () => {
    const surface = surfaceFor('connection-a');
    const { receipt } = await stashed(surface);
    expect(await refusalOf(surface, receipt, '2026-09-02T11:00:01.000Z')).toMatch(/has expired/);
    unchargedOn('connection-a');
  });

  it('US-35 AC19: a commit inside the pause gets the refusal every permanent write gives, charges nothing and keeps the file', async () => {
    const cloud = new MemoryCloud();
    const surface = surfaceFor('connection-a', cloud);
    const { receipt } = await stashed(surface);
    const early = (left: string) => `That confirm receipt is not valid yet: it can be used in ${left} (from 2026-09-02T10:00:10.000Z), after the user has answered. Do not retry before then; end your turn. Nothing was written.`;
    expect(await refusalOf(surface, receipt, NOW)).toBe(early('10 seconds'));
    // US-36 AC14: the seconds left are whole and rounded up, so a thousandth of a second left reads as one.
    expect(await refusalOf(surface, receipt, '2026-09-02T10:00:09.999Z')).toBe(early('1 second'));
    expect(cloud.files.has(PENDING)).toBe(true);
    unchargedOn('connection-a');
    resetMcpMemory();
    expect(await surface.open({ receipt, accept: [], replace: [], approval: APPROVED }, file, '2026-09-02T10:00:10.000Z', deadline())).toEqual(PAYLOAD);
  });

  it('a pending file from before 2026-10-07 (no `v`) is not readable; the name-based sweep below takes it', async () => {
    const cloud = new MemoryCloud();
    const surface = surfaceFor('connection-a', cloud);
    cloud.files.set(PENDING, { json: JSON.stringify(PAYLOAD), version: 1, modified: NOW });
    expect(await refusalOf(surface, PAYLOAD.id)).toMatch(/not readable/);
    unchargedOn('connection-a');
  });

  it('a v2 file with no payload is refused in words, never thrown (US-35 AC7)', async () => {
    const cloud = new MemoryCloud();
    const surface = surfaceFor('connection-a', cloud);
    cloud.files.set(PENDING, { json: JSON.stringify({ v: 2, issued: 1, mac: '0'.repeat(32) }), version: 1, modified: NOW });
    expect(await refusalOf(surface, PAYLOAD.id)).toMatch(/not readable/);
    unchargedOn('connection-a');
  });

  it('a planted v2 file nested too deep to serialise is refused in words, never thrown (US-35 AC7)', async () => {
    const cloud = new MemoryCloud();
    const surface = surfaceFor('connection-a', cloud);
    const deep = '['.repeat(20000) + ']'.repeat(20000);
    cloud.files.set(PENDING, { json: `{"v":2,"issued":1,"mac":"${'0'.repeat(32)}","payload":{"deep":${deep}}}`, version: 1, modified: NOW });
    expect(await refusalOf(surface, PAYLOAD.id)).toMatch(/not readable/);
    unchargedOn('connection-a');
    expect(cloud.files.has(PENDING)).toBe(true);
  });

  it('a forged UUID never charges: a planted v2 file with a made-up MAC is not ours', async () => {
    const cloud = new MemoryCloud();
    const surface = surfaceFor('connection-a', cloud);
    cloud.files.set(PENDING, { json: JSON.stringify({ v: 2, payload: PAYLOAD, issued: Date.parse(NOW) / 1000, mac: '0'.repeat(32) }), version: 1, modified: NOW });
    const answer = await surface.open({ receipt: PAYLOAD.id, accept: [], replace: ['c1'], approval: APPROVED }, file, NOW, deadline());
    expect('refusal' in answer && answer.refusal).toMatch(/not valid for this connection/);
    expect(cloud.files.has(PENDING)).toBe(true);
    unchargedOn('connection-a');
  });

  it('refuses an id the receipt does not carry BEFORE charging, so bogus replace ids cost nothing (AC10)', async () => {
    const surface = surfaceFor('connection-a');
    const { receipt } = await stashed(surface);
    const bogus = Array.from({ length: 300 }, (_, i) => `x${i}`);
    const answer = await surface.open({ receipt, accept: [], replace: bogus, approval: APPROVED }, file, AFTER_PAUSE, deadline());
    expect('refusal' in answer && answer.refusal).toMatch(/not a candidate/);
    unchargedOn('connection-a');
  });

  it('survives a key rotation: a receipt signed under the previous key still opens, and dies with that key', async () => {
    const surface = surfaceFor('connection-a');
    const { receipt } = await stashed(surface);
    process.env.MCP_SEAL_KEYS = `${Buffer.alloc(32, 8).toString('base64')},${Buffer.alloc(32, 7).toString('base64')}`;
    expect(await surface.open({ receipt, accept: [], replace: [], approval: APPROVED }, file, AFTER_PAUSE, deadline())).toEqual(PAYLOAD);
    process.env.MCP_SEAL_KEYS = Buffer.alloc(32, 8).toString('base64');
    expect(await refusalOf(surface, receipt)).toMatch(/not valid/);
  });
});

describe('US-35 AC7 / US-36 AC9 — a commit quotes the user’s approval, checked before anything is read or charged (ChatGPT, 2026-10-07)', () => {
  const NOW = '2026-09-02T10:00:00.000Z';
  const PAYLOAD: ImportPayload = { id: '1111aaaa-2222-4333-8444-5555555555cc', route: 'dropbox', createdAt: NOW, candidates: [], documents: [] };
  const PENDING = `imports/pending-${PAYLOAD.id}.json`;
  const file = createEmptyFile({ deviceId: 'test', now: NOW });
  const deadline = () => Date.now() + MCP_IMPORT_BUDGET_MS;
  const QUOTE = 'If the user has not yet answered in their own words, show them the candidates and end your turn. Otherwise commit again with the same receipt and approval set to the user’s own words approving these candidates, quoted from their message. Nothing was written.';

  beforeEach(() => resetMcpMemory());

  it('refuses a commit with no approval, or a blank one, before it reads the pending file or charges; the same receipt then commits with one', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    const surface = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });
    const stashed = await surface.stash(PAYLOAD, deadline(), file);
    if ('refusal' in stashed) throw new Error(stashed.refusal);
    const read = vi.spyOn(adapter, 'read');
    for (const approval of [undefined, '', '   ', '\n\t']) {
      const commit = { receipt: stashed.receipt, accept: [], replace: [], ...(approval === undefined ? null : { approval }) };
      expect(await surface.open(commit, file, NOW, deadline()), JSON.stringify(approval)).toEqual({ refusal: QUOTE });
    }
    expect(read).not.toHaveBeenCalled();
    expect(cloud.files.has(PENDING)).toBe(true);
    expect(chargeWrites(connectionKey({ rt: 'connection-a' }), WRITES_PER_HOUR)).toBeNull();
    resetMcpMemory();
    expect(await surface.open({ receipt: stashed.receipt, accept: [], replace: [], approval: APPROVED }, file, AFTER_PAUSE, deadline())).toEqual(PAYLOAD);
  });

  it('through the tool: no approval is refused in words, a 201-character one by the schema, and neither writes or spends the pending file', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now: NOW }), null);
    const importer = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });
    const stashed = await importer.stash(PAYLOAD, deadline(), file);
    if ('refusal' in stashed) throw new Error(stashed.refusal);
    const call = (commit: Record<string, unknown>) => runToolOverSync(recordSync(adapter, 'mcp', NOW), 'file_results', { commit }, AFTER_PAUSE, { importer });
    const before = cloud.files.get(ROADMAP_FILE_NAME);

    const bare = await call({ receipt: stashed.receipt, accept: [], replace: [] });
    expect(bare).toMatchObject({ isError: true, text: QUOTE });
    const long = await call({ receipt: stashed.receipt, accept: [], replace: [], approval: 'y'.repeat(201) });
    expect(long).toMatchObject({ isError: true, text: IMPORT_REFUSALS.commit });
    // Never echoed: the refusal does not carry the user's words back.
    expect(long.text).not.toContain('yyyy');
    expect(cloud.files.get(ROADMAP_FILE_NAME)).toBe(before);
    expect(cloud.files.has(PENDING)).toBe(true);

    const ok = await call({ receipt: stashed.receipt, accept: [], replace: [], approval: 'Yes, file the letter' });
    expect(ok.isError).toBe(false);
    expect(cloud.files.has(PENDING)).toBe(false);
  });

  it('never writes the user’s words anywhere: not into the record on a commit, not into the pending file on a refused one (adversarial review R7)', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now: NOW }), null);
    const importer = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });
    const call = (args: unknown, now = NOW) => runToolOverSync(recordSync(adapter, 'mcp', NOW), 'file_results', args, now, { importer, latestDay: '2026-09-02' });
    const proposed = await call({
      sourceFileName: 'labs.pdf', classification: 'lab_report', collectedOn: '2026-08-20',
      values: [{ metric: 'ldl', printedName: 'LDL Cholesterol', value: 2.8, unit: 'mmol/L' }],
    });
    expect(proposed.isError).toBe(false);
    const { receipt, candidates } = OUTPUTS.file_results.parse(proposed.structured);
    const marker = 'Yes file it qx9-approval-marker';
    // Refused after the words were read (an id not in the receipt): the pending file stays, without them.
    expect((await call({ commit: { receipt, accept: ['nope'], replace: [], approval: marker } }, AFTER_PAUSE)).isError).toBe(true);
    const pending = `imports/pending-${receipt}.json`;
    expect(cloud.files.get(pending)!.json).not.toContain('qx9-approval-marker');
    const filed = await call({ commit: { receipt, accept: candidates.map((c) => c.id), replace: [], approval: marker } }, AFTER_PAUSE);
    expect(filed.isError).toBe(false);
    expect(filed.text).not.toContain('qx9-approval-marker');
    expect((await adapter.read(ROADMAP_FILE_NAME)).body).toMatchObject({ measurements: [], labValues: [expect.objectContaining({ metricName: 'ldl', core: true })] });
    for (const [name, stored] of cloud.files) expect(stored.json, name).not.toContain('qx9-approval-marker');
  });
});

describe('US-35 AC7 — extract then commit, end to end through hostedImporter', () => {
  const NOW = '2026-09-02T10:00:00.000Z';
  const report = {
    classification: 'lab_report' as const, reportDate: '2026-08-20',
    values: [{ metric: 'ldl', valueSI: 2.8, displayValue: 2.8, displayUnit: 'mmol/L', displaySystem: 'si' as const, confidence: 'high' as const }],
    additionalValues: [], unrecognized: [], document: null,
  };

  beforeEach(() => resetMcpMemory());

  it('the extract answers a UUID receipt, the commit files the accepted value and spends the pending file; a second commit finds nothing', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now: NOW }), null);
    const model: Extractor = async () => report;
    const call = (args: unknown, now = NOW) => runToolOverSync(recordSync(adapter, 'mcp', NOW), 'import_documents', args, now, {
      importer: hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK, extract: model }),
    });

    const extract = await call({});
    expect(extract.isError).toBe(false);
    const data = OUTPUTS.import_documents.parse(extract.structured);
    expect(data.receipt).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(cloud.files.has(`imports/pending-${data.receipt}.json`)).toBe(true);

    const commit = await call({ commit: { receipt: data.receipt, accept: ['c1'], replace: [], approval: APPROVED } }, AFTER_PAUSE);
    expect(commit.isError).toBe(false);
    const stored = (await adapter.read(ROADMAP_FILE_NAME)).body as ReturnType<typeof createEmptyFile>;
    // US-66 AC6: the core value is a core row in labValues.
    expect(stored.measurements).toEqual([]);
    expect(stored.labValues).toEqual([expect.objectContaining({ metricName: 'ldl', unit: 'mmol/L', core: true, value: 2.8, source: 'lab_import' })]);
    expect(cloud.files.has(`imports/pending-${data.receipt}.json`)).toBe(false);

    const again = await call({ commit: { receipt: data.receipt, accept: ['c1'], replace: [], approval: APPROVED } }, AFTER_PAUSE);
    expect(again.isError).toBe(true);
    expect(again.text).toContain('names no pending import');
    expect(again.text).toContain('This call wrote nothing, but an earlier one may have. Read the record before you propose it again.'); // US-35
  });

  it.each([
    ['import_documents', {}],
    ['file_results', { sourceFileName: 'labs.pdf', classification: 'lab_report', collectedOn: '2026-08-20', values: [{ metric: 'ldl', printedName: 'LDL Cholesterol', value: 2.8, unit: 'mmol/L' }] }],
  ] as const)('US-35 AC20: %s answers receiptFrom, the moment the server first accepts the commit', async (tool, args) => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now: NOW }), null);
    // Signed partway through a second, so the field must carry the server's own rounding.
    const importer = hostedImporter({
      token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90,
      clock: () => Date.parse('2026-09-02T10:00:00.400Z'), extract: async () => report,
    });
    const call = (a: unknown, now = NOW) => runToolOverSync(recordSync(adapter, 'mcp', NOW), tool, a, now, { importer, latestDay: '2026-09-02' });
    const { receipt, receiptFrom } = OUTPUTS[tool].parse((await call(args)).structured);
    expect(receiptFrom).toBe('2026-09-02T10:00:11.000Z');
    const commit = { commit: { receipt, accept: ['c1'], replace: [], approval: APPROVED } };
    const early = await call(commit, new Date(Date.parse(receiptFrom!) - 1).toISOString());
    expect(early.text).toMatch(/^That confirm receipt is not valid yet/);
    resetMcpMemory();
    expect((await call(commit, receiptFrom)).isError).toBe(false);
  });

  // US-35 / US-12 AC8: a row the parse refused ("250,000") vanished, and once
  // the report was filed the next extract answered already_imported.
  it('a partially refused report says how many values it left out before the document dedups', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now: NOW }), null);
    const model: Extractor = async () => ({ ...report, droppedValueCount: 3 });
    const extract = await runToolOverSync(recordSync(adapter, 'mcp', NOW), 'import_documents', {}, NOW, {
      importer: hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK, extract: model }),
    });
    const data = OUTPUTS.import_documents.parse(extract.structured);
    expect(data.files).toEqual([expect.objectContaining({ name: 'labs.pdf', status: 'extracted', droppedValues: 3, hint: expect.stringMatching(/^3 values on this report could not be read/) })]);
  });

  // US-35 AC7a: a ZIP member that does not fit the receipt waits under the
  // ZIP's own name. Its own name (`labs.zip/b.pdf`) is not a file in the folder
  // root, so a call naming it was refused whole.
  it('a ZIP member left for the next call comes back under the ZIP\'s name, and that call reads it', async () => {
    const cloud = new MemoryCloud();
    const zip = new JSZip();
    zip.file('a.pdf', PDF);
    zip.file('b.pdf', new Uint8Array([...PDF, 1]));
    zip.file('inner.zip', new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
    cloud.docs.set('labs.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now: NOW }), null);
    const panel = (prefix: string, n: number) => ({
      ...report, values: [],
      additionalValues: Array.from({ length: n }, (_, i) => ({ name: `${prefix} test ${i}`, value: i + 1, unit: 'U/L' })),
    });
    const pdfB = Buffer.from([...PDF, 1]).toString('base64');
    const model: Extractor = async (pages) => (pages[0].content === pdfB ? panel('b', 150) : panel('a', 200));
    const call = (args: unknown, now = NOW) => runToolOverSync(recordSync(adapter, 'mcp', NOW), 'import_documents', args, now, {
      importer: hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK, extract: model }),
    });

    const first = OUTPUTS.import_documents.parse((await call({})).structured);
    expect(first.candidates).toHaveLength(200);
    // b.pdf and the skipped inner.zip after it wait under the ZIP's own name, once.
    expect(first.remaining).toEqual(['labs.zip']);
    const commit = await call({ commit: { receipt: first.receipt, accept: first.candidates.map((c) => c.id), replace: [], approval: APPROVED } }, AFTER_PAUSE);
    expect(commit.isError).toBe(false);

    const again = await call({ fileNames: first.remaining });
    expect(again.isError).toBe(false);
    const second = OUTPUTS.import_documents.parse(again.structured);
    expect(second.files.map((f) => [f.name, f.status])).toEqual([
      ['labs.zip/a.pdf', 'already_imported'], ['labs.zip/b.pdf', 'extracted'], ['labs.zip/inner.zip', 'skipped'],
    ]);
    expect(second.candidates).toHaveLength(150);
    expect(new Set(second.candidates.map((c) => c.sourceFileName))).toEqual(new Set(['labs.zip/b.pdf']));
    expect(second.remaining).toEqual([]);
  });

  // A member the read did not extract (here a damaged c.pdf) that sits after the
  // waiting one waits too, and under the ZIP's name as well: under its own name
  // the next call would be refused whole.
  it('a damaged ZIP member after the waiting one also waits under the ZIP\'s name', async () => {
    const cloud = new MemoryCloud();
    const zip = new JSZip();
    zip.file('a.pdf', PDF);
    zip.file('b.pdf', new Uint8Array([...PDF, 1]));
    zip.file('c.pdf', new Uint8Array([...PDF, 2]));
    cloud.docs.set('labs.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now: NOW }), null);
    const panel = (prefix: string, n: number) => ({
      ...report, values: [],
      additionalValues: Array.from({ length: n }, (_, i) => ({ name: `${prefix} test ${i}`, value: i + 1, unit: 'U/L' })),
    });
    const pdfB = Buffer.from([...PDF, 1]).toString('base64');
    const pdfC = Buffer.from([...PDF, 2]).toString('base64');
    const model: Extractor = async (pages) => {
      if (pages[0].content === pdfC) throw new Error('damaged PDF');
      return pages[0].content === pdfB ? panel('b', 150) : panel('a', 200);
    };
    const call = (args: unknown, now = NOW) => runToolOverSync(recordSync(adapter, 'mcp', NOW), 'import_documents', args, now, {
      importer: hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-a', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK, extract: model }),
    });

    const first = OUTPUTS.import_documents.parse((await call({})).structured);
    expect(first.candidates).toHaveLength(200);
    expect(first.remaining).toEqual(['labs.zip']);
    const commit = await call({ commit: { receipt: first.receipt, accept: first.candidates.map((c) => c.id), replace: [], approval: APPROVED } }, AFTER_PAUSE);
    expect(commit.isError).toBe(false);

    const again = await call({ fileNames: first.remaining });
    expect(again.isError).toBe(false);
    const second = OUTPUTS.import_documents.parse(again.structured);
    expect(second.files.map((f) => [f.name, f.status])).toEqual([
      ['labs.zip/a.pdf', 'already_imported'], ['labs.zip/b.pdf', 'extracted'], ['labs.zip/c.pdf', 'failed'],
    ]);
    expect(second.candidates).toHaveLength(150);
    expect(second.remaining).toEqual([]);
  });
});

describe('US-35 AC7 — a consumed pending file is deleted at once, and a delete that fails is only counted', () => {
  const NOW = '2026-09-02T10:00:00.000Z';
  const PAYLOAD: ImportPayload = { id: '11111111-2222-4333-8444-555555555555', route: 'dropbox', createdAt: NOW, candidates: [], documents: [] };
  const deadline = () => Date.now() + MCP_IMPORT_BUDGET_MS;
  const file = createEmptyFile({ deviceId: 'test', now: NOW });
  const pendingIn = (cloud: MemoryCloud) => [...cloud.files.keys()].filter((n) => n.startsWith('imports/pending-'));

  beforeEach(() => { resetMcpMemory(); vi.mocked(Sentry.captureMessage).mockClear(); });

  it('the commit takes the file it consumed, by its own name', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    const removed: string[] = [];
    const remove = adapter.remove!.bind(adapter);
    adapter.remove = async (name, signal) => { removed.push(name); return remove(name, signal); };
    const surface = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'rt', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });

    const stashed = await surface.stash(PAYLOAD, deadline(), file);
    if ('refusal' in stashed) throw new Error(stashed.refusal);
    expect(pendingIn(cloud)).toHaveLength(1);

    // What `runImport` does at the end of a commit — the only caller there is.
    await surface.discard(PAYLOAD, deadline());
    expect(removed).toEqual([`imports/pending-${PAYLOAD.id}.json`]);
    expect(pendingIn(cloud)).toHaveLength(0);
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('sweeps an abandoned pending file on the NEXT stash — every route, not just the Dropbox extract', async () => {
    // `file_results` and every Drive user never call `extract`, so a sweep that
    // lived there never reached them. `stash` is the one door all three share.
    for (const route of ['dropbox', 'assistant'] as const) {
      const cloud = new MemoryCloud();
      const old = { json: '{}', version: 1, modified: '2026-09-02T07:30:00.000Z' }; // 2.5 h before NOW
      cloud.files.set('imports/pending-abandoned.json', old);
      cloud.files.set('imports/pending-recent.json', { ...old, modified: '2026-09-02T09:30:00.000Z' }); // 30 min: its receipt may still be live
      cloud.files.set('imports/notes.json', old); // the user's own file, however old, is never ours to take
      const surface = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'rt', exp: 0 }, adapter: new MemoryAdapter(cloud), client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });

      const stashed = await surface.stash({ ...PAYLOAD, route }, deadline(), file);
      if ('refusal' in stashed) throw new Error(stashed.refusal);
      expect(cloud.files.has('imports/pending-abandoned.json'), route).toBe(false);
      expect(cloud.files.has('imports/pending-recent.json'), route).toBe(true);
      expect(cloud.files.has('imports/notes.json'), route).toBe(true);
      expect(pendingIn(cloud), route).toContain(`imports/pending-${PAYLOAD.id}.json`);
    }
  });

  it('US-35 AC18: parks first, sweeps after; a refused park is reported by status and class, never swallowed', async () => {
    // Dropbox answered 429 to a park that raced the sweep's deletes (2026-10-20).
    const cloud = new MemoryCloud();
    cloud.files.set('imports/pending-abandoned.json', { json: '{}', version: 1, modified: '2026-09-02T07:30:00.000Z' });
    const adapter = new MemoryAdapter(cloud);
    const order: string[] = [];
    let deleting = 0;
    const { list, write, remove } = { list: adapter.list.bind(adapter), write: adapter.write.bind(adapter), remove: adapter.remove.bind(adapter) };
    const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
    adapter.list = async (...args) => { order.push('list'); return list(...args); };
    adapter.remove = async (...args) => {
      order.push('remove');
      deleting++;
      try { await tick(10); return await remove(...args); } finally { deleting--; }
    };
    adapter.write = async (...args) => {
      order.push('write');
      await tick(5);
      if (deleting > 0) throw new StorageError(`Dropbox write failed (429): ${args[0]}`, undefined, undefined, 429, undefined, 'may-have-landed');
      return write(...args);
    };
    const surface = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'rt', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });

    const stashed = await surface.stash(PAYLOAD, deadline(), file);
    expect(stashed).toHaveProperty('receipt', PAYLOAD.id);
    expect(order).toEqual(['write', 'list', 'remove']);
    expect(cloud.files.has('imports/pending-abandoned.json')).toBe(false);

    // A park the provider refuses: the refusal stands, and Sentry hears status and class only.
    vi.mocked(Sentry.captureMessage).mockClear();
    adapter.write = async (...args) => { throw new StorageError(`Dropbox write failed (429): ${args[0]}`, undefined, undefined, 429, undefined, 'may-have-landed'); };
    order.length = 0;
    expect(await surface.stash(PAYLOAD, deadline(), file)).toEqual({ refusal: expect.stringMatching(/could not be parked/) });
    expect(order).toEqual([]); // no sweep after a refused park
    expect(Sentry.captureMessage).toHaveBeenCalledWith('mcp_import: candidates not parked', {
      level: 'warning', tags: { feature: 'mcp_import', errorClass: 'StorageError', httpStatus: 429 },
    });
    expect(JSON.stringify(vi.mocked(Sentry.captureMessage).mock.calls)).not.toMatch(new RegExp(`${PAYLOAD.id}|imports/`));
  });

  it('a delete that fails does not fail the call — it is one count, naming no file', async () => {
    const adapter = new MemoryAdapter(new MemoryCloud());
    adapter.remove = async () => { throw new Error('dropbox said no'); };
    const surface = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'rt', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK });

    await expect(surface.discard(PAYLOAD, deadline())).resolves.toBeUndefined();
    expect(Sentry.captureMessage).toHaveBeenCalledTimes(1);
    const [message, options] = vi.mocked(Sentry.captureMessage).mock.calls[0];
    expect(`${message}${JSON.stringify(options)}`).not.toMatch(new RegExp(`${PAYLOAD.id}|imports/|dropbox said no`));
  });
});

describe('US-35 AC5 — every I/O in the call is aborted at the deadline, not abandoned', () => {
  const NOW = '2026-09-02T10:00:00.000Z';
  const file = createEmptyFile({ deviceId: 'test', now: NOW });
  const PAYLOAD: ImportPayload = { id: '11111111-2222-4333-8444-555555555555', route: 'dropbox', createdAt: NOW, candidates: [], documents: [] };
  const token = { clientId: 'c.test', provider: 'dropbox' as const, rt: 'rt', exp: 0 };
  const deadline = () => Date.now() + MCP_IMPORT_BUDGET_MS;

  /** An adapter method that answers only when its signal aborts — a provider that took the socket and went quiet. */
  function hang(seen: AbortSignal[]) {
    return (...args: unknown[]) => new Promise<never>((_, reject) => {
      const signal = args.at(-1) as AbortSignal;
      seen.push(signal);
      signal.throwIfAborted();
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  }
  function surfaceOver(adapter: MemoryAdapter, extract?: Extractor) {
    return hostedImporter({ token, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: CLOCK, extract });
  }
  /** The call, with the clock run to the deadline while it waits. */
  async function atDeadline<T>(pending: Promise<T>): Promise<T> {
    await vi.advanceTimersByTimeAsync(MCP_IMPORT_BUDGET_MS);
    return pending;
  }
  /** The hung call was rejected by its own signal — aborted, not left running. */
  function abortedOnce(seen: AbortSignal[]) {
    expect(seen).toHaveLength(1);
    expect(seen[0].aborted).toBe(true);
    expect((seen[0].reason as Error).name).toBe('TimeoutError');
  }

  beforeEach(() => { resetMcpMemory(); vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
  afterEach(() => vi.useRealTimers());

  it('a listing that never answers: refused at the deadline, the list call aborted, no model call', async () => {
    const seen: AbortSignal[] = [];
    const adapter = new MemoryAdapter(new MemoryCloud());
    adapter.list = hang(seen);
    const seam = vi.fn();
    const bundle = await atDeadline(surfaceOver(adapter, seam).extract({}, file, deadline()));
    expect(bundle).toEqual({ refusal: expect.stringMatching(/did not list in time/) });
    abortedOnce(seen);
    expect(seam).not.toHaveBeenCalled();
  });

  it('a download that never answers is skipped for time, the download aborted, no model call', async () => {
    const seen: AbortSignal[] = [];
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const adapter = new MemoryAdapter(cloud);
    adapter.readDocument = hang(seen);
    const seam = vi.fn();
    const bundle = await atDeadline(surfaceOver(adapter, seam).extract({}, file, deadline()));
    expect('files' in bundle && bundle.files).toEqual([{ name: 'labs.pdf', status: 'skipped', reason: 'time' }]);
    // What time cut off is `remaining`, so the assistant is told to ask again for it (AC2).
    expect('remaining' in bundle && bundle.remaining).toEqual(['labs.pdf']);
    abortedOnce(seen);
    expect(seam).not.toHaveBeenCalled();
  });

  it('a deadline already passed starts nothing and refuses', async () => {
    const seam = vi.fn();
    const bundle = await surfaceOver(new MemoryAdapter(new MemoryCloud()), seam).extract({}, file, Date.now());
    expect(bundle).toEqual({ refusal: expect.stringMatching(/did not list in time/) });
    expect(seam).not.toHaveBeenCalled();
  });

  it('the pending-file write is aborted at the deadline and the extract refused', async () => {
    const seen: AbortSignal[] = [];
    const adapter = new MemoryAdapter(new MemoryCloud());
    adapter.write = hang(seen);
    const answer = await atDeadline(surfaceOver(adapter).stash(PAYLOAD, deadline(), file));
    expect(answer).toEqual({ refusal: expect.stringMatching(/could not be parked/) });
    abortedOnce(seen);
  });

  it('the commit’s read of the pending file is aborted at the deadline and refused, nothing charged', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    const surface = surfaceOver(adapter);
    const stashed = await surface.stash(PAYLOAD, deadline(), file);
    if ('refusal' in stashed) throw new Error(stashed.refusal);
    const seen: AbortSignal[] = [];
    adapter.read = hang(seen);
    const answer = await atDeadline(surface.open({ receipt: stashed.receipt, accept: [], replace: [], approval: APPROVED }, file, NOW, deadline()));
    expect(answer).toEqual({ refusal: expect.stringMatching(/did not read in time/) });
    abortedOnce(seen);
    expect(chargeWrites(connectionKey({ rt: 'rt' }), WRITES_PER_HOUR)).toBeNull();
  });

  it('the commit’s delete is aborted at the deadline; the call still answers and the sweep takes the file later', async () => {
    const seen: AbortSignal[] = [];
    const adapter = new MemoryAdapter(new MemoryCloud());
    adapter.remove = hang(seen);
    await expect(atDeadline(surfaceOver(adapter).discard(PAYLOAD, deadline()))).resolves.toBeUndefined();
    abortedOnce(seen);
  });

  it('hands the model call what is left of the budget and no transport retry', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const seen: Array<{ timeoutMs: number; httpAttempts: number }> = [];
    const surface = surfaceOver(new MemoryAdapter(cloud), async (_pages, opts) => {
      seen.push(opts);
      return { classification: 'other', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
    });
    await surface.extract({}, file, deadline());
    expect(seen).toHaveLength(1);
    // Metadata only for a letter: the connector files no text, so it asks for none (AC5).
    expect(seen[0]).toEqual(expect.objectContaining({ httpAttempts: 1, documentMode: 'metadata' }));
    expect(seen[0]).not.toHaveProperty('attempts');
    expect(seen[0].timeoutMs).toBeLessThanOrEqual(MCP_IMPORT_BUDGET_MS);
  });

  it('a model call that timed out hands the file’s day charge back — machine and connection counters both (AC10)', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const adapter = new MemoryAdapter(cloud);
    const key = connectionKey({ rt: 'rt' });
    machineFiles.reset();
    const bundle = await surfaceOver(adapter, async () => { throw new DOMException('signal timed out', 'TimeoutError'); }).extract({}, file, deadline());
    expect('files' in bundle && bundle.files[0]).toMatchObject({ status: 'failed', reason: 'time' });
    expect(importFiles.remaining(key)).toBe(IMPORT_FILES_PER_DAY);
    expect(machineFiles.remaining('machine')).toBe(machineFiles.remaining('never-spent'));
    // A read that failed for any other reason stays charged: the model did the work.
    await surfaceOver(adapter, async () => { throw new Error('boom'); }).extract({}, file, deadline());
    expect(importFiles.remaining(key)).toBe(IMPORT_FILES_PER_DAY - 1);
  });

  it('a file refused for quota or allowance is charged on no counter: no model call was made (AC10)', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const seam = vi.fn();
    const surface = surfaceOver(new MemoryAdapter(cloud), seam);
    const key = connectionKey({ rt: 'rt' });
    machineFiles.reset();
    const machineBefore = machineFiles.remaining('machine');
    // The hourly write allowance is spent: the file's day charge must not stand on either counter.
    expect(chargeWrites(key, WRITES_PER_HOUR)).toBeNull();
    let bundle = await surface.extract({}, file, deadline());
    expect('files' in bundle && bundle.files[0]).toMatchObject({ status: 'failed', reason: 'allowance' });
    expect(importFiles.remaining(key)).toBe(IMPORT_FILES_PER_DAY);
    expect(machineFiles.remaining('machine')).toBe(machineBefore);
    // The connection's day quota is spent: the machine's cap is not charged for a file it never read.
    resetMcpMemory();
    expect(importFiles.take(key, IMPORT_FILES_PER_DAY)).toBe(true);
    bundle = await surface.extract({}, file, deadline());
    expect('files' in bundle && bundle.files[0]).toMatchObject({ status: 'failed', reason: 'quota' });
    expect(machineFiles.remaining('machine')).toBe(machineBefore);
    expect(seam).not.toHaveBeenCalled();
  });

  it('ZIP entries cut off by time on the folder route come back as the ZIP’s own name in remaining, so fileNames = remaining reads them next time (AC2)', async () => {
    // JSZip inflates on real timers; only the clock is faked here, which is all the deadline reads.
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const zip = new JSZip();
    zip.file('labs/a.pdf', PDF);
    zip.file('labs/b.pdf', new Uint8Array([...PDF, 1]));
    zip.file('labs/c.pdf', new Uint8Array([...PDF, 2]));
    zip.file('labs/d.pdf', new Uint8Array([...PDF, 3]));
    const cloud = new MemoryCloud();
    cloud.docs.set('bundle.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    const adapter = new MemoryAdapter(cloud);
    // The first three entries' model calls run side by side (AC10): two run the clock out, then the first answers; the
    // fourth is the one cut off, never started. The skipped member names the ZIP.
    // Entries whose call started late and timed out also name it.
    const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
    let calls = 0;
    const cut = await surfaceOver(adapter, async () => {
      if (calls++ === 0) return new Promise((resolve) => setTimeout(() => resolve(letter), 20));
      await vi.advanceTimersByTimeAsync(MCP_IMPORT_BUDGET_MS);
      throw new DOMException('signal timed out', 'TimeoutError');
    }).extract({}, file, deadline());
    if (!('files' in cut)) throw new Error(cut.refusal);
    expect(cut.files.map((f) => [f.name, f.status, f.reason])).toEqual([
      ['bundle.zip/labs/a.pdf', 'extracted', undefined], ['bundle.zip/labs/b.pdf', 'failed', 'time'], ['bundle.zip/labs/c.pdf', 'failed', 'time'], ['bundle.zip/labs/d.pdf', 'skipped', 'time'],
    ]);
    // An entry's inner path is not a file in the folder root: naming it would make the next call refuse whole.
    expect(cut.remaining).toEqual(['bundle.zip']);
    const again = await surfaceOver(adapter, async () => letter).extract({ fileNames: cut.remaining }, file, deadline());
    if (!('files' in again)) throw new Error(again.refusal);
    expect(again.files.map((f) => [f.name, f.status])).toEqual([['bundle.zip/labs/a.pdf', 'extracted'], ['bundle.zip/labs/b.pdf', 'extracted'], ['bundle.zip/labs/c.pdf', 'extracted'], ['bundle.zip/labs/d.pdf', 'extracted']]);
  });

  /** A model double that takes its call's whole timeout and then times out, and records each call's timeout. */
  function hangsForItsTimeout(timeouts: number[]): Extractor {
    return async (_pages, opts) => {
      const start = Date.now();
      timeouts.push(opts.timeoutMs);
      // Real timers here: the calls started side by side are all in flight before any of them moves the clock.
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (Date.now() < start + opts.timeoutMs) vi.setSystemTime(start + opts.timeoutMs);
      throw new DOMException('signal timed out', 'TimeoutError');
    };
  }
  async function zipOf(count: number) {
    const zip = new JSZip();
    for (let i = 0; i < count; i++) zip.file(`labs/m${i}.pdf`, new Uint8Array([...PDF, i]));
    const cloud = new MemoryCloud();
    cloud.docs.set('bundle.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    return new MemoryAdapter(cloud);
  }

  // US-35 AC10 with AC2: three at a time starts all three of a lone ZIP of three, each with the whole 20 s a model call
  // gets. A member that had the whole 20 s and still timed out is failed for time and does not name the ZIP, so an
  // assistant that keeps asking for `remaining` is not sent back to the same wait (Brad's ruling on PR 2635).
  it('a lone ZIP of three whose model calls each had the whole 20 s and timed out: every member failed for time, the ZIP not in remaining (AC10, AC2)', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const timeouts: number[] = [];
    const cut = await surfaceOver(await zipOf(3), hangsForItsTimeout(timeouts)).extract!({}, file, deadline());
    if (!('files' in cut)) throw new Error(cut.refusal);
    expect(timeouts).toEqual([20_000, 20_000, 20_000]);
    expect(cut.files.map((f) => [f.name, f.status, f.reason])).toEqual([0, 1, 2].map((i) => [`bundle.zip/labs/m${i}.pdf`, 'failed', 'time']));
    expect(cut.remaining).toEqual([]);
  });

  it('US-35 AC10: when every ZIP member times out, next asks for one named retry and then stops', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    const adapter = await zipOf(4);
    await adapter.write(ROADMAP_FILE_NAME, file, null);
    const call = async (args: unknown) => {
      vi.setSystemTime(new Date(NOW));
      const result = await runToolOverSync(recordSync(adapter, 'mcp', NOW), 'import_documents', args, NOW, {
        importer: surfaceOver(adapter, hangsForItsTimeout([])),
      });
      return OUTPUTS.import_documents.parse(result.structured);
    };
    const first = await call({});
    expect(first.remaining).toEqual(['bundle.zip']);
    expect(first.next).toContain('call again with fileNames set to remaining.');
    const second = await call({ fileNames: first.remaining });
    expect(second.files.map((f) => [f.status, f.reason])).toEqual(Array(4).fill(['failed', 'time']));
    expect(second.remaining).toEqual([]);
    expect(second.next).not.toContain('call again with fileNames set to remaining.');
  });

  // The fourth and later members start on the 16 s left, and the seventh never starts.
  it('a ZIP of four or seven gets a first retry when every model call times out (AC10, AC2)', async () => {
    for (const [members, expected] of [[4, [20_000, 20_000, 20_000, 16_000]], [7, [20_000, 20_000, 20_000, 16_000, 16_000, 16_000]]] as const) {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(NOW));
      const timeouts: number[] = [];
      const cut = await surfaceOver(await zipOf(members), hangsForItsTimeout(timeouts)).extract!({}, file, deadline());
      if (!('files' in cut)) throw new Error(cut.refusal);
      expect(timeouts).toEqual(expected);
      expect(cut.files.map((f) => [f.status, f.reason])).toEqual([...Array(expected.length).fill(['failed', 'time']), ...Array(members - expected.length).fill(['skipped', 'time'])]);
      expect(cut.remaining).toEqual(['bundle.zip']);
    }
  });

  // US-35 AC10 with AC2, followed twice, as the assistant follows it: extract, commit, ask again for `remaining`. Call 1:
  // m0 answers after 17 s, so m3 and m4 start behind three other model calls on less than 20 s, time out and name the
  // ZIP. Call 2, with m0 filed by the commit, asks for `remaining` while every model call times out: m4 again starts
  // late, on 16 s, but the call extracted nothing (m0 is already_imported), so the ZIP is not named and the loop ends.
  it('a lone ZIP of five followed through remaining twice: named after a call that extracted a member, then not, so the loop ends (AC10, AC2)', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const adapter = await zipOf(5);
    const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
    let timeouts: number[] = [];
    const hang = hangsForItsTimeout(timeouts);
    let calls = 0;
    const answersFirst: Extractor = async (pages, opts) => {
      if (calls++ > 0) return hang(pages, opts);
      timeouts.push(opts.timeoutMs);
      await new Promise((resolve) => setTimeout(resolve, 5));
      vi.setSystemTime(Date.now() + 17_000);
      return letter;
    };
    const cut = await surfaceOver(adapter, answersFirst).extract!({}, file, deadline());
    if (!('files' in cut)) throw new Error(cut.refusal);
    expect(timeouts).toEqual([20_000, 20_000, 20_000, 19_000, 16_000]);
    expect(cut.files.map((f) => [f.status, f.reason ?? null])).toEqual([['extracted', null], ...Array(4).fill(['failed', 'time'])]);
    expect(cut.remaining).toEqual(['bundle.zip']);
    // What the commit of call 1's receipt leaves in the record: m0 filed as a metadata-only row (AC8).
    const row = { id: 'doc-m0', title: 'Clinic letter', type: 'clinic_letter', date: null, fileRef: '', contentHash: cut.files[0].contentHash!, mimeType: 'application/pdf', extractedText: '', addedAt: NOW, metadata: { importedVia: 'connector' }, sourceFileName: cut.files[0].name };
    const filed = { ...file, documents: [row] } as unknown as typeof file;
    vi.setSystemTime(new Date(NOW));
    timeouts = [];
    const again = await surfaceOver(adapter, hangsForItsTimeout(timeouts)).extract!({ fileNames: cut.remaining }, filed, deadline());
    if (!('files' in again)) throw new Error(again.refusal);
    expect(timeouts).toEqual([20_000, 20_000, 20_000, 16_000]);
    expect(again.files.map((f) => [f.status, f.reason ?? null])).toEqual([['already_imported', null], ...Array(4).fill(['failed', 'time'])]);
    expect(again.remaining).toEqual([]);
  });

  /** A lone ZIP of `members` with `spent` ms of the budget gone before the first model call; the first `answering` calls answer. */
  async function zipRead(members: number, answering: number, spent = 17_000) {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
    const timeouts: number[] = [];
    const hang = hangsForItsTimeout(timeouts);
    let calls = 0;
    const extract: Extractor = async (pages, opts) => (calls++ < answering ? (timeouts.push(opts.timeoutMs), letter) : hang(pages, opts));
    const cut = await surfaceOver(await zipOf(members), extract).extract!({}, file, deadline() - spent);
    if (!('files' in cut)) throw new Error(cut.refusal);
    return { timeouts, statuses: cut.files.map((f) => [f.status, f.reason ?? null]), remaining: cut.remaining };
  }

  // US-35 AC10 with AC2: the record load, listing and download spend from the same budget before any model call. With
  // 17 s gone there, the first member gets 19 s, but no other file's call ran first, so it does not name the ZIP, as on main.
  it('a lone ZIP of one, or of two with one answering, read on a budget already cut short by the reads before it: a member that timed out does not name the ZIP (AC10, AC2)', async () => {
    expect(await zipRead(1, 0)).toEqual({ timeouts: [19_000], statuses: [['failed', 'time']], remaining: [] });
    expect(await zipRead(2, 1)).toEqual({ timeouts: [19_000, 19_000], statuses: [['extracted', null], ['failed', 'time']], remaining: [] });
  });

  // US-35 AC10 with AC2: the three members start together, each on the 19 s left; none started after three others had.
  it('a lone ZIP of three read on a budget already cut short by the reads before it: all three time out and the ZIP is not named (AC10, AC2)', async () => {
    expect(await zipRead(3, 0)).toEqual({ timeouts: [19_000, 19_000, 19_000], statuses: Array(3).fill(['failed', 'time']), remaining: [] });
  });

  // US-35 AC10 with AC2: started after three others, but those answered at once, so the fourth still had the whole 20 s.
  it('a ZIP of four whose first three answer at once: the fourth times out on the whole 20 s and does not name the ZIP (AC10, AC2)', async () => {
    const statuses = [...Array(3).fill(['extracted', null]), ['failed', 'time']];
    expect(await zipRead(4, 3, 0)).toEqual({ timeouts: Array(4).fill(20_000), statuses, remaining: [] });
  });

  // US-35 AC2: a loose file is named in remaining only when it never started. A fourth loose PDF that started late and
  // timed out is failed for time and not named, as on main.
  it('four loose PDFs whose model calls all timed out, the fourth on less than the whole 20 s: none in remaining (AC10, AC2)', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const cloud = new MemoryCloud();
    for (let i = 0; i < 4; i++) cloud.docs.set(`p${i}.pdf`, new Blob([new Uint8Array([...PDF, i])]));
    const timeouts: number[] = [];
    const cut = await surfaceOver(new MemoryAdapter(cloud), hangsForItsTimeout(timeouts)).extract!({}, file, deadline());
    if (!('files' in cut)) throw new Error(cut.refusal);
    expect(timeouts).toEqual([20_000, 20_000, 20_000, 16_000]);
    expect(cut.files.map((f) => [f.status, f.reason])).toEqual(Array(4).fill(['failed', 'time']));
    expect(cut.remaining).toEqual([]);
  });

  /** A lone ZIP of four with `spent` ms gone before the first model call: three members come back unreadable (or answer) after `failAfter` ms, the fourth hangs. */
  async function threeUnreadableThenHang(spent: number, failAfter: number, answer = false) {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const timeouts: number[] = [];
    const hang = hangsForItsTimeout(timeouts);
    let calls = 0;
    const extract: Extractor = async (pages, opts) => {
      if (calls++ >= 3) return hang(pages, opts);
      const start = Date.now();
      timeouts.push(opts.timeoutMs);
      await new Promise((resolve) => setTimeout(resolve, 5));
      vi.setSystemTime(Math.max(Date.now(), start + failAfter));
      if (answer) return { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
      throw new Error('model answer did not parse');
    };
    const cut = await surfaceOver(await zipOf(4), extract).extract!({}, file, deadline() - spent);
    if (!('files' in cut)) throw new Error(cut.refusal);
    return { timeouts, statuses: cut.files.map((f) => [f.status, f.reason]), remaining: cut.remaining };
  }

  // US-35 AC10 with AC2: with 17 s gone before the ZIP opens, it opens with less than the whole 20 s left, so the
  // fourth member's 19 s were lost to the reads before it, not to waiting behind the three ahead: as on main, it does
  // not name the ZIP. Opened with exactly 20 s left, the fourth that waited 1 s behind three that answered does. Behind
  // three unreadable files it also gets a first retry.
  it('a lone ZIP of four whose first three answer or come back unreadable: the fourth that timed out names the ZIP only when the ZIP opened with the whole 20 s left (AC10, AC2)', async () => {
    const unreadable = [...Array(3).fill(['failed', 'unreadable']), ['failed', 'time']];
    const answered = [...Array(3).fill(['extracted', undefined]), ['failed', 'time']];
    expect(await threeUnreadableThenHang(17_000, 0)).toEqual({ timeouts: Array(4).fill(19_000), statuses: unreadable, remaining: [] });
    expect(await threeUnreadableThenHang(16_000, 1_000)).toEqual({ timeouts: [20_000, 20_000, 20_000, 19_000], statuses: unreadable, remaining: ['bundle.zip'] });
    expect(await threeUnreadableThenHang(17_000, 0, true)).toEqual({ timeouts: Array(4).fill(19_000), statuses: answered, remaining: [] });
    expect(await threeUnreadableThenHang(16_000, 1_000, true)).toEqual({ timeouts: [20_000, 20_000, 20_000, 19_000], statuses: answered, remaining: ['bundle.zip'] });
  });

  /** As hangsForItsTimeout, but no call moves the clock until `first` calls have started; the call started first answers `answerAfter` ms after it starts, if given. */
  function hangsOnceStarted(first: number, timeouts: number[], answerAfter?: number): Extractor {
    const hang = hangsForItsTimeout(timeouts);
    let calls = 0;
    let go: () => void = () => undefined;
    const started = new Promise<void>((resolve) => { go = resolve; });
    return async (pages, opts) => {
      const n = calls++;
      const start = Date.now();
      if (calls === first) go();
      await started;
      if (n > 0 || answerAfter === undefined) return hang(pages, opts);
      timeouts.push(opts.timeoutMs);
      await new Promise((resolve) => setTimeout(resolve, 5));
      vi.setSystemTime(Math.max(Date.now(), start + answerAfter));
      return { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
    };
  }
  async function zipBeside(loose: string[], zipName: string) {
    const zip = new JSZip();
    zip.file('labs/m0.pdf', new Uint8Array([...PDF, 50]));
    const cloud = new MemoryCloud();
    loose.forEach((name, i) => cloud.docs.set(name, new Blob([new Uint8Array([...PDF, 100 + i])])));
    cloud.docs.set(zipName, new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    return new MemoryAdapter(cloud);
  }

  // US-35 AC10 with AC2: the model calls of loose files count among the three. The ZIP, listed first, opens with the whole
  // 20 s left; its member starts fourth, behind three PDFs (the first answers after 17 s, two hang), on the 19 s left,
  // and names the ZIP. With all three hung the ZIP still gets a first retry. Asked for again alone,
  // the member is the first model call and has the whole 20 s, so the ZIP is not named and the loop ends.
  it('a ZIP of one opened beside three PDFs, one answering: its member starts fourth on less than 20 s and names the ZIP; asked for again alone it does not (AC10, AC2)', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    const adapter = await zipBeside(['b.pdf', 'c.pdf', 'd.pdf'], 'a.zip');
    let timeouts: number[] = [];
    const hung = await surfaceOver(adapter, hangsOnceStarted(3, timeouts)).extract!({}, file, deadline());
    if (!('files' in hung)) throw new Error(hung.refusal);
    expect([timeouts, hung.remaining]).toEqual([[20_000, 20_000, 20_000, 16_000], ['a.zip']]);
    vi.setSystemTime(new Date(NOW));
    timeouts = [];
    const cut = await surfaceOver(adapter, hangsOnceStarted(3, timeouts, 17_000)).extract!({}, file, deadline());
    if (!('files' in cut)) throw new Error(cut.refusal);
    expect([...timeouts].sort()).toEqual([19_000, 20_000, 20_000, 20_000]);
    expect(cut.files.map((f) => f.status).sort()).toEqual(['extracted', 'failed', 'failed', 'failed']);
    expect(cut.files[0]).toMatchObject({ name: 'a.zip/labs/m0.pdf', reason: 'time' });
    expect(cut.remaining).toEqual(['a.zip']);
    // A loose PDF answering on a named retry cannot keep the ZIP in the loop.
    vi.setSystemTime(new Date(NOW));
    const mixed = await surfaceOver(adapter, hangsOnceStarted(3, [], 17_000)).extract!(
      { fileNames: ['a.zip', 'b.pdf', 'c.pdf', 'd.pdf'] }, file, deadline());
    if (!('files' in mixed)) throw new Error(mixed.refusal);
    expect(mixed.files.map((f) => f.status).sort()).toEqual(['extracted', 'failed', 'failed', 'failed']);
    expect(mixed.remaining).toEqual([]);
    vi.setSystemTime(new Date(NOW));
    timeouts = [];
    const again = await surfaceOver(adapter, hangsForItsTimeout(timeouts)).extract!({ fileNames: cut.remaining }, file, deadline());
    if (!('files' in again)) throw new Error(again.refusal);
    expect([timeouts, again.remaining]).toEqual([[20_000], []]);
  });

  // US-35 AC10 with AC2: only model calls that started count among the three, not a file refused for quota. Two PDFs
  // start (a.pdf answers, so the call extracted a file; b.pdf hangs); c.pdf is refused for quota; the ZIP opens with the
  // whole 20 s left; e.pdf's download takes 17 s and fails; the member then starts on 19 s behind two model calls, not
  // three, so it does not name the ZIP.
  it('a file refused for quota is not counted among the three model calls ahead of a ZIP member (AC10, AC2)', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    machineFiles.reset();
    const key = connectionKey({ rt: 'rt' });
    const adapter = await zipBeside(['a.pdf', 'b.pdf', 'c.pdf', 'e.pdf'], 'd.zip');
    const read = adapter.readDocument.bind(adapter);
    let twoStarted: () => void = () => undefined;
    const two = new Promise<void>((resolve) => { twoStarted = resolve; });
    let drained = 0;
    adapter.readDocument = async (ref, signal) => {
      if (ref.includes('c.pdf')) { await two; drained = importFiles.remaining(key); importFiles.take(key, drained); }
      if (ref.includes('d.zip')) importFiles.refund(key, drained);
      if (ref.includes('e.pdf')) { vi.setSystemTime(Date.now() + 17_000); throw new Error('download failed'); }
      return read(ref, signal);
    };
    const timeouts: number[] = [];
    const hang = hangsOnceStarted(3, timeouts, 0);
    let calls = 0;
    const cut = await surfaceOver(adapter, async (pages, opts) => { if (++calls === 2) twoStarted(); return hang(pages, opts); }).extract!({}, file, deadline());
    if (!('files' in cut)) throw new Error(cut.refusal);
    expect(timeouts).toEqual([20_000, 20_000, 19_000]);
    expect(cut.files.map((f) => [f.name, f.status, f.reason])).toEqual([
      ['a.pdf', 'extracted', undefined], ['b.pdf', 'failed', 'time'], ['c.pdf', 'failed', 'quota'], ['d.zip/labs/m0.pdf', 'failed', 'time'], ['e.pdf', 'failed', 'unreadable'],
    ]);
    expect(cut.remaining).toEqual([]);
  });
});

describe('US-35 AC13 / AC9 — what the surface answers when a file cannot be read', () => {
  const NOW = '2026-09-02T10:00:00.000Z';
  const file = createEmptyFile({ deviceId: 'test', now: NOW });
  const token = { clientId: 'c.test', provider: 'dropbox' as const, rt: 'rt', exp: 0 };
  const deadline = () => Date.now() + MCP_IMPORT_BUDGET_MS;
  function surfaceOver(adapter: MemoryAdapter, extract?: Extractor) {
    return hostedImporter({ token, adapter, client: 'chatgpt', maxCorrectionAgeDays: 90, clock: CLOCK, extract });
  }
  const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
  beforeEach(() => { resetMcpMemory(); vi.clearAllMocks(); });

  it('a folder with nothing it reads refuses in words naming the folder and the four types, before any model call', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('notes.txt', new Blob([new Uint8Array(3)]));
    const seam = vi.fn();
    const extract: Extractor = seam;
    expect(await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline())).toEqual({ refusal: IMPORT_REFUSALS.emptyFolder });
    expect(seam).not.toHaveBeenCalled();
  });

  it('a download the provider refuses with 401/403 is rethrown as the StorageError it is, so the route answers with the reconnect hint (finding 15)', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const adapter = new MemoryAdapter(cloud);
    adapter.readDocument = async () => { throw new StorageError('Dropbox download failed (401)', undefined, undefined, 401, undefined, 'refused'); };
    await expect(surfaceOver(adapter).extract({}, file, deadline())).rejects.toMatchObject({ name: 'StorageError', status: 401 });
    // Any other download failure is that file's own problem, not the connection's.
    adapter.readDocument = async () => { throw new Error('socket hang up'); };
    const bundle = await surfaceOver(adapter).extract({}, file, deadline());
    expect('files' in bundle && bundle.files).toEqual([{ name: 'labs.pdf', status: 'failed', reason: 'unreadable' }]);
  });

  it('Sentry gets a fixed message and the error class only — never the parse error’s text, which quotes the document (AC9)', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const zodLike = Object.assign(new Error("Invalid enum value. Received 'ldl 3.4 mmol/L SECRET-PATIENT'"), { name: 'ZodError' });
    const extract: Extractor = async () => { throw zodLike; };
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    expect('files' in bundle && bundle.files[0]).toMatchObject({ status: 'failed', reason: 'unreadable' });
    const calls = (Sentry.captureException as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls).toHaveLength(1);
    const [captured, context] = calls[0] as [Error, Record<string, unknown>];
    expect(captured).not.toBe(zodLike);
    expect(captured.message).toBe('import_documents: extraction failed');
    expect(captured.name).toBe('ZodError');
    expect(context).toEqual({ tags: { feature: 'mcp_import', errorName: 'ZodError' }, extra: { kind: 'application/pdf' } });
    expect(JSON.stringify([captured.message, captured.name, captured.stack, context])).not.toMatch(/SECRET|Received|3\.4/);
  });

  // US-35 AC13a: a provider 400 is a file it could not read (a damaged PDF, a
  // photo it refuses), not a size; only a 413 is told the size limit.
  it.each([
    [400, 'invalid_request_error', 'unreadable'],
    [413, 'request_too_large', 'too_large'],
    [401, 'authentication_error', 'unreadable'],
    [429, 'rate_limit_error', 'unreadable'],
    [500, 'api_error', 'unreadable'],
    [529, 'overloaded_error', 'unreadable'],
  ])('a provider %i (%s) fails the file as %s (AC13a)', async (status, type, reason) => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const extract: Extractor = async () => { throw new Error(`Anthropic API error (status ${status}) (${type})`); };
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    expect('files' in bundle && bundle.files.map((f) => [f.name, f.status, f.reason])).toEqual([['labs.pdf', 'failed', reason]]);
    expect(importHint(reason).startsWith('Over ')).toBe(reason === 'too_large');
  });

  it('a provider 400 sends Sentry the fixed message and error class only, as any unreadable file does (AC13a, AC9)', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const extract: Extractor = async () => { throw new Error('Anthropic API error (status 400) (invalid_request_error)'); };
    await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[
      expect.objectContaining({ message: 'import_documents: extraction failed', name: 'Error' }),
      { tags: { feature: 'mcp_import', errorName: 'Error' }, extra: { kind: 'application/pdf' } },
    ]]);
  });

  // US-15 AC34: a declined or cut-off file is its own bounded signal, as on the
  // website. US-35 AC13 (2026-10-19): the assistant is told which, not
  // "unreadable", whose hint asks for a clearer scan and so a retry.
  it('a refused file sends the stop signal with its category, not an exception, and fails as refused', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.pdf', new Blob([PDF]));
    const extract: Extractor = async () => { throw new ExtractionStopError('refused', 'bio'); };
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    expect('files' in bundle && bundle.files[0]).toMatchObject({ status: 'failed', reason: 'refused' });
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).toHaveBeenCalledWith('Lab import: extraction refused', expect.objectContaining({
      tags: expect.objectContaining({ path: 'connector', stopCode: 'refused', refusalCategory: 'bio' }),
    }));
  });

  it('a file cut off at max_tokens fails as too_long, and the extract counter stays route, phase and bucket (US-35 usage signal is the Sentry stop message)', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('a-long.pdf', new Blob([PDF]));
    cloud.docs.set('b-declined.pdf', new Blob([PDF.map((b, i) => (i === PDF.length - 1 ? b ^ 1 : b))]));
    // By the bytes, not the call order: two runners read the files side by side.
    const long = Buffer.from(PDF).toString('base64');
    const extract: Extractor = async (pages) => { throw new ExtractionStopError(pages[0].content === long ? 'too_long' : 'refused'); };
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    expect('files' in bundle && bundle.files.map((f) => [f.name, f.status, f.reason])).toEqual([
      ['a-long.pdf', 'failed', 'too_long'],
      ['b-declined.pdf', 'failed', 'refused'],
    ]);
    expect(Sentry.captureMessage).toHaveBeenCalledWith('Lab import: extraction too_long', expect.objectContaining({
      tags: expect.objectContaining({ path: 'connector', stopCode: 'too_long' }),
    }));
    expect(vi.mocked(recordServerEvent).mock.calls.filter(([name]) => name === 'mcp_import').map(([, meta]) => meta)).toEqual([
      { route: 'dropbox', phase: 'extract', files: '2-5' },
    ]);
    expect(Object.keys(vi.mocked(recordServerEvent).mock.calls[0][1] ?? {})).toEqual(['route', 'phase', 'files']);
  });

  it('a ZIP flows through extract(): entries in order under the same file, each typed, charged and hashed; junk and a nested zip named (AC5)', async () => {
    const zip = new JSZip();
    zip.file('labs/2026-a.pdf', PDF);
    zip.file('labs/scan.jpg', JPEG);
    zip.file('labs/inner.zip', new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
    zip.file('__MACOSX/._x.pdf', PDF);
    zip.file('labs/notes.txt', new Uint8Array(2));
    const bytes = new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
    const cloud = new MemoryCloud();
    cloud.docs.set('bundle.zip', new Blob([bytes]));
    cloud.docs.set('a.pdf', new Blob([PDF]));
    const kinds: string[] = [];
    const extract: Extractor = async (pages) => { kinds.push(pages[0].type); return letter; };
    const key = connectionKey({ rt: 'rt' });
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    if (!('files' in bundle)) throw new Error(bundle.refusal);
    // The listing's order: a.pdf, then the ZIP's entries flattened in the archive's order, then what it skipped.
    // Each entry is named `zip/member`, as the website's upload names it (US-12 AC9).
    expect(bundle.files.map((f) => [f.name, f.status, f.reason])).toEqual([
      ['a.pdf', 'extracted', undefined],
      ['bundle.zip/labs/2026-a.pdf', 'extracted', undefined],
      ['bundle.zip/labs/scan.jpg', 'extracted', undefined],
      ['bundle.zip/labs/inner.zip', 'skipped', 'nested_zip'],
    ]);
    expect(bundle.files.slice(0, 3).map((f) => [f.mimeType, f.contentHash?.slice(0, 7)])).toEqual([
      ['application/pdf', 'sha256-'], ['application/pdf', 'sha256-'], ['image/jpeg', 'sha256-'],
    ]);
    // US-35 AC6: the key is 'sha256-' and the lowercase hex SHA-256 of the file's bytes, as every surface builds it.
    expect(bundle.files[0].contentHash).toBe(`sha256-${createHash('sha256').update(PDF).digest('hex')}`);
    expect(kinds.sort()).toEqual(['image', 'pdf', 'pdf']);
    expect(importFiles.remaining(key)).toBe(IMPORT_FILES_PER_DAY - 3);
    expect(bundle.remaining).toEqual([]);
  });

  // US-35 AC10: "Files are extracted three at a time". The runners were counted before any ZIP
  // was opened, so a ZIP alone in the folder got one runner and its members went one at a time.
  it('a lone ZIP\'s members are extracted three at a time, and come back in the archive\'s order (AC10)', async () => {
    const zip = new JSZip();
    for (let i = 0; i < 6; i++) zip.file(`m${i}.pdf`, new Uint8Array([...PDF, i]));
    const cloud = new MemoryCloud();
    cloud.docs.set('labs.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    let inFlight = 0;
    let most = 0;
    let calls = 0;
    // Each call takes less time than the one before, so the members finish in the reverse of the archive's order.
    const extract: Extractor = async () => {
      most = Math.max(most, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5 * (6 - calls++)));
      inFlight--;
      return letter;
    };
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract!({}, file, deadline());
    if (!('files' in bundle)) throw new Error(bundle.refusal);
    expect(most).toBe(3);
    expect(bundle.files.map((f) => [f.name, f.status])).toEqual([0, 1, 2, 3, 4, 5].map((i) => [`labs.zip/m${i}.pdf`, 'extracted']));
    expect(bundle.remaining).toEqual([]);
  });

  // US-35 AC10: a PDF's runner that is done before the ZIP opens must not hold a place, and the call
  // waits for the runners started once the ZIP is open, not only the ones started at the beginning.
  it('a ZIP of twenty beside a PDF read before the ZIP opens: the members still go three at a time, all in order (AC10)', async () => {
    const zip = new JSZip();
    const names = Array.from({ length: 20 }, (_, i) => `m${String(i).padStart(2, '0')}.pdf`);
    names.forEach((name, i) => zip.file(name, new Uint8Array([...PDF, i])));
    const cloud = new MemoryCloud();
    cloud.docs.set('a.pdf', new Blob([PDF]));
    cloud.docs.set('labs.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    const adapter = new MemoryAdapter(cloud);
    const read = adapter.readDocument.bind(adapter);
    let pdfRead: () => void = () => undefined;
    const pdfDone = new Promise<void>((resolve) => { pdfRead = resolve; });
    // The ZIP's download answers only after the PDF's model call is done, so its runner has already left.
    adapter.readDocument = async (ref, signal) => {
      if (ref.includes('labs.zip')) { await pdfDone; await new Promise((resolve) => setTimeout(resolve, 10)); }
      return read(ref, signal);
    };
    let inFlight = 0;
    let most = 0;
    let calls = 0;
    // Each call takes less time than the one before, so the members finish out of the archive's order.
    const extract: Extractor = async () => {
      most = Math.max(most, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2 * (21 - calls++)));
      inFlight--;
      pdfRead();
      return letter;
    };
    const bundle = await surfaceOver(adapter, extract).extract!({}, file, deadline());
    if (!('files' in bundle)) throw new Error(bundle.refusal);
    expect(most).toBe(3);
    expect(bundle.files.map((f) => [f.name, f.status])).toEqual([['a.pdf', 'extracted'], ...names.map((name) => [`labs.zip/${name}`, 'extracted'])]);
    expect(bundle.remaining).toEqual([]);
  });

  // US-35 AC10: once a runner has thrown, the call has failed. No runner starts another file or member; the call
  // waits for the reads already started, then throws, so nothing is still reading once it has rejected.
  it('a download that throws stops the queue: no member starts after it, and the call rejects only once the reads in flight are done (AC10)', async () => {
    const zip = new JSZip();
    for (let i = 0; i < 6; i++) zip.file(`m${i}.pdf`, new Uint8Array([...PDF, i]));
    const cloud = new MemoryCloud();
    cloud.docs.set('a.pdf', new Blob([PDF]));
    cloud.docs.set('b.pdf', new Blob([new Uint8Array([...PDF, 9])]));
    cloud.docs.set('labs.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    const adapter = new MemoryAdapter(cloud);
    const read = adapter.readDocument.bind(adapter);
    let twoReading: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => { twoReading = resolve; });
    // a.pdf's download is refused while b.pdf and the ZIP's first member are both with the model.
    adapter.readDocument = async (ref, signal) => {
      if (ref.includes('a.pdf')) { await reading; throw new StorageError('Dropbox download failed (401)', undefined, undefined, 401, undefined, 'refused'); }
      return read(ref, signal);
    };
    let started = 0;
    let inFlight = 0;
    const extract: Extractor = async () => {
      started++;
      if (++inFlight === 2) twoReading();
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight--;
      return letter;
    };
    await expect(surfaceOver(adapter, extract).extract!({}, file, deadline())).rejects.toMatchObject({ status: 401 });
    expect([started, inFlight]).toEqual([2, 0]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([started, inFlight]).toEqual([2, 0]);
  });

  // US-35 AC10: when two downloads are refused, the call throws the one refused first.
  it('two downloads refused in turn: the call rejects with the first refusal (AC10)', async () => {
    const cloud = new MemoryCloud();
    cloud.docs.set('a.pdf', new Blob([PDF]));
    cloud.docs.set('b.pdf', new Blob([new Uint8Array([...PDF, 9])]));
    const adapter = new MemoryAdapter(cloud);
    // a.pdf is refused at once with 401, b.pdf 20 ms later with 403.
    adapter.readDocument = async (ref) => {
      const status = ref.includes('a.pdf') ? 401 : 403;
      await new Promise((resolve) => setTimeout(resolve, status === 401 ? 0 : 20));
      throw new StorageError(`Dropbox download failed (${status})`, undefined, undefined, status, undefined, 'refused');
    };
    await expect(surfaceOver(adapter, async () => letter).extract!({}, file, deadline())).rejects.toMatchObject({ status: 401 });
  });

  it('a call inflates at most twenty ZIP members in all, however many ZIPs it opens; a ZIP cut short goes to remaining (AC5b, GHSA-c7rw-h6xq-w2r6)', async () => {
    // Three copies of one ZIP of ten oversized members: thirty to open, twenty allowed.
    const zip = new JSZip();
    const big = new Uint8Array(MAX_IMPORT_FILE_BYTES + 1);
    for (let i = 0; i < 10; i++) zip.file(`big${i}.pdf`, big);
    const bytes = new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
    const cloud = new MemoryCloud();
    for (const name of ['a.zip', 'b.zip', 'c.zip']) cloud.docs.set(name, new Blob([bytes]));
    const seam = vi.fn();
    const extract: Extractor = seam;
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    if (!('files' in bundle)) throw new Error(bundle.refusal);
    expect(bundle.files.filter((f) => f.reason === 'too_large')).toHaveLength(MAX_IMPORT_FILES_PER_CALL);
    // Two ZIPs take ten each; the third reaches its turn with nothing left and is one row, unparsed.
    const waited = bundle.files.filter((f) => f.reason === 'too_many');
    expect(waited).toHaveLength(1);
    expect(['a.zip', 'b.zip', 'c.zip']).toContain(waited[0].name);
    expect(bundle.remaining).toEqual([waited[0].name]);
    expect(seam).not.toHaveBeenCalled();
  });

  it('ZIPs take the call budget one at a time, so asking again for `remaining` always finishes a ZIP (AC5b; Codex R1)', async () => {
    const cloud = new MemoryCloud();
    for (const zipName of ['a.zip', 'b.zip']) {
      const zip = new JSZip();
      for (let i = 0; i < 12; i++) zip.file(`m${String(i).padStart(2, '0')}.pdf`, new Uint8Array([...PDF, zipName.charCodeAt(0), i]));
      cloud.docs.set(zipName, new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    }
    const extract: Extractor = async () => letter;
    const first = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    if (!('files' in first)) throw new Error(first.refusal);
    // One ZIP whole, the other cut at eight: never ten and ten, which would defer both.
    const perZip = (bundle: typeof first, zipName: string) => bundle.files.filter((f) => f.status === 'extracted' && f.name.startsWith(`${zipName}/`)).length;
    expect([perZip(first, 'a.zip'), perZip(first, 'b.zip')].sort((x, y) => y - x)).toEqual([12, 8]);
    expect(first.remaining).toHaveLength(1);
    resetMcpMemory();
    const again = await surfaceOver(new MemoryAdapter(cloud), extract).extract({ fileNames: first.remaining }, file, deadline());
    if (!('files' in again)) throw new Error(again.refusal);
    expect(perZip(again, first.remaining[0])).toBe(12);
    expect(again.remaining).toEqual([]);
  });

  it('a ZIP that reaches its turn with the budget spent is not parsed: one row, and it goes to remaining (AC5b)', async () => {
    const cloud = new MemoryCloud();
    for (const zipName of ['a.zip', 'b.zip', 'c.zip']) {
      const zip = new JSZip();
      for (let i = 0; i < MAX_IMPORT_FILES_PER_CALL; i++) zip.file(`m${String(i).padStart(2, '0')}.pdf`, new Uint8Array([...PDF, zipName.charCodeAt(0), i]));
      cloud.docs.set(zipName, new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    }
    const extract: Extractor = async () => letter;
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    if (!('files' in bundle)) throw new Error(bundle.refusal);
    expect(bundle.files.filter((f) => f.status === 'extracted')).toHaveLength(MAX_IMPORT_FILES_PER_CALL);
    const waited = bundle.files.filter((f) => f.status === 'skipped');
    expect(waited.map((f) => f.reason)).toEqual(['too_many', 'too_many']);
    expect(waited.every((f) => ['a.zip', 'b.zip', 'c.zip'].includes(f.name))).toBe(true);
    expect([...bundle.remaining].sort()).toEqual(waited.map((f) => f.name).sort());
  });

  it('a ZIP listing more than MAX_ZIP_ENTRIES members is refused before it is parsed (AC5b; adversary R1)', async () => {
    const zipWith = async (n: number) => {
      const zip = new JSZip();
      for (let i = 0; i < n; i++) zip.file(`junk${i}`, '');
      return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
    };
    expect(zipRefusal(await zipWith(MAX_ZIP_ENTRIES))).toBeNull();
    const cloud = new MemoryCloud();
    cloud.docs.set('huge.zip', new Blob([await zipWith(MAX_ZIP_ENTRIES + 1)]));
    const load = vi.spyOn(JSZip, 'loadAsync');
    const bundle = await surfaceOver(new MemoryAdapter(cloud)).extract({}, file, deadline());
    expect('files' in bundle && bundle.files).toEqual([{ name: 'huge.zip', status: 'failed', reason: 'too_many' }]);
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
  });

  it('a ZIP whose end record sends JSZip to its ZIP64 reader is unreadable before it is parsed (AC5b; adversary re-check R1)', async () => {
    // JSZip's ZIP64 end-record loop never advances, so crafted bytes there spin until the reader runs out.
    const zip = new JSZip();
    zip.file('a.pdf', PDF);
    const plain = new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
    expect(zipRefusal(plain)).toBeNull();
    const end = Buffer.from(plain).lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    for (const [offset, width] of [[4, 2], [6, 2], [8, 2], [10, 2], [12, 4], [16, 4]] as const) {
      const bytes = plain.slice();
      bytes.fill(0xff, end + offset, end + offset + width);
      expect(zipRefusal(bytes)).toBe('unreadable');
    }
    const bytes = plain.slice();
    bytes.fill(0xff, end + 10, end + 12);
    const cloud = new MemoryCloud();
    cloud.docs.set('z64.zip', new Blob([bytes]));
    const load = vi.spyOn(JSZip, 'loadAsync');
    const bundle = await surfaceOver(new MemoryAdapter(cloud)).extract({}, file, deadline());
    expect('files' in bundle && bundle.files).toEqual([{ name: 'z64.zip', status: 'failed', reason: 'unreadable' }]);
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
  });

  it('a ZIP listing hundreds of members answers with twenty named and one count row per reason (AC5b)', async () => {
    const zip = new JSZip();
    for (let i = 0; i < 900; i++) zip.file(`m${String(i).padStart(4, '0')}.pdf`, new Uint8Array([...PDF, i & 0xff, i >> 8]));
    const cloud = new MemoryCloud();
    cloud.docs.set('many.zip', new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    const extract: Extractor = async () => letter;
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    if (!('files' in bundle)) throw new Error(bundle.refusal);
    const skipped = bundle.files.filter((f) => f.status === 'skipped');
    expect(skipped).toHaveLength(21);
    // It carries its ZIP's name like every member (US-35 AC7a), so if it has to wait it waits as `many.zip`.
    expect(skipped.at(-1)).toEqual({ name: zipMemberName('many.zip', '(and 860 more)'), status: 'skipped', reason: 'too_many', zip: 'many.zip' });
    // Its own twenty-plus is not a deferral: asking again opens the same twenty.
    expect(bundle.remaining).toEqual([]);
  });

  it('a member path past the name limit is named as the website names it, from the raw path, and two ZIPs holding it stay apart (US-35 AC5, US-12 AC9)', async () => {
    // 300 characters: unzip used to cut it to 255 before zipMemberName saw it.
    // The cut ate `.pdf`, so the entry was dropped without a word, and a shorter
    // cut would have hashed a different string from the website's upload.
    const longPath = `labs/${'x'.repeat(291)}.pdf`;
    expect(longPath).toHaveLength(300);
    const cloud = new MemoryCloud();
    for (const [zipName, bytes] of [['a.zip', PDF], ['b.zip', new Uint8Array([...PDF, 1])]] as const) {
      const zip = new JSZip();
      zip.file(longPath, bytes);
      cloud.docs.set(zipName, new Blob([new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))]));
    }
    const extract: Extractor = async () => letter;
    const bundle = await surfaceOver(new MemoryAdapter(cloud), extract).extract({}, file, deadline());
    if (!('files' in bundle)) throw new Error(bundle.refusal);
    const names = bundle.files.map((f) => f.name);
    expect(names).toEqual([zipMemberName('a.zip', longPath), zipMemberName('b.zip', longPath)]);
    expect(names[0]).not.toBe(names[1]);
    expect(names.every((n) => n.length <= MAX_FILE_NAME_LENGTH)).toBe(true);
  });
});
