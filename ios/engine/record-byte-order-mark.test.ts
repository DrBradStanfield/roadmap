// US-25 AC11r: a record saved with a UTF-8 byte order mark (some Windows editors add one) reads
// the same everywhere. Browsers' Response.text() and TextDecoder drop one leading mark, and the
// local file adapter does the same (US-31 AC8). The iPhone engine decodes through Swift's
// String(decoding:as:), which keeps it; the fake natives here keep it too (Node's Buffer does).
import { afterEach, describe, expect, it, vi } from 'vitest';
import vm from 'node:vm';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ROADMAP_FILE_NAME } from '../../packages/health-core/src/adapter';
import { dropboxRead } from '../../packages/health-core/src/dropbox-rest';
import { FileAdapter } from '../../packages/health-core/src/file-adapter';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { days, FakeDrive, FakeDropbox, phone, recordWith, withOtherCopy } from './cloud.test-helpers';

const BOM = '\uFEFF';
const here = dirname(fileURLToPath(import.meta.url));

/** The shim alone in an empty context, over natives that decode bytes with no mark handling, as Swift does. */
async function shimmed() {
  const out = await build({
    stdin: { contents: "export { installShim } from './shim';", resolveDir: here, loader: 'ts' },
    bundle: true, format: 'iife', globalName: 'Shim', target: 'safari17', platform: 'neutral', write: false, logLevel: 'silent',
  });
  const ctx = vm.createContext({});
  vm.runInContext(out.outputFiles[0].text, ctx);
  const native = {
    http() { throw new Error('no requests here'); }, cancelHttp() {}, setTimer() { return 0; }, clearTimer() {},
    utf8Encode: (text: string) => new Uint8Array(Buffer.from(text, 'utf8')).buffer,
    utf8Decode: (bytes: ArrayBuffer) => Buffer.from(new Uint8Array(bytes)).toString('utf8'),
  };
  (ctx as { Shim: { installShim(g: object, n: object): void } }).Shim.installShim(ctx, native);
  return <T>(code: string): T => vm.runInContext(code, ctx) as T;
}

describe('US-25 AC11r: the engine decodes UTF-8 as a browser does', () => {
  // EF BB BF is the mark, 7B 7D is "{}".
  it.each([
    ['Response.text()', 'new Response(new Uint8Array([0xEF, 0xBB, 0xBF, 0x7B, 0x7D])).text()', '{}'],
    ['Response.json()', 'new Response(new Uint8Array([0xEF, 0xBB, 0xBF, 0x7B, 0x7D])).json().then(JSON.stringify)', '{}'],
    ['Blob.text()', 'new Blob([new Uint8Array([0xEF, 0xBB, 0xBF, 0x41])]).text()', 'A'],
    ['TextDecoder', 'Promise.resolve(new TextDecoder().decode(new Uint8Array([0xEF, 0xBB, 0xBF, 0x41])))', 'A'],
    ['a second mark is kept', 'Promise.resolve(new TextDecoder().decode(new Uint8Array([0xEF, 0xBB, 0xBF, 0xEF, 0xBB, 0xBF, 0x41])))', `${BOM}A`],
    ['a mark after the first character is kept', 'new Response(new Uint8Array([0x41, 0xEF, 0xBB, 0xBF])).text()', `A${BOM}`],
    ['no mark: unchanged', 'new Response("µmol/L ✓").text()', 'µmol/L ✓'],
    ['empty: unchanged', 'new Response(new Uint8Array([])).text()', ''],
  ])('%s', async (_name, code, expected) => {
    const run = await shimmed();
    expect(await run<Promise<string>>(code)).toBe(expected);
  });
});

describe('US-25 AC11r: a record saved with a byte order mark reads the same on every reader', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('the website and server (Dropbox), the CLI and stdio MCP server (local file) and the iPhone (Dropbox, Drive) agree', async () => {
    const record = await recordWith(['2026-10-01'], 'web');
    const text = BOM + JSON.stringify(record);

    // Website and hosted server: health-core's Dropbox read over the platform's own Response.
    vi.stubGlobal('fetch', async () => new Response(Buffer.from(text, 'utf8'), { headers: { 'Dropbox-API-Result': '{"rev":"r1"}' } }));
    const web = (await dropboxRead('test-token-good', ROADMAP_FILE_NAME)).body as RoadmapFile;

    // CLI and stdio MCP server: the local file adapter.
    const dir = mkdtempSync(join(tmpdir(), 'record-bom-'));
    let local: RoadmapFile;
    try {
      writeFileSync(join(dir, ROADMAP_FILE_NAME), text, 'utf8');
      local = (await new FileAdapter(join(dir, ROADMAP_FILE_NAME)).read(ROADMAP_FILE_NAME)).body as RoadmapFile;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // iPhone, Dropbox: the engine's own open, through the shim.
    const dropbox = new FakeDropbox();
    dropbox.file = { text, rev: 1 };
    const onDropbox = await phone(dropbox);
    const dropboxView = JSON.parse(await onDropbox.engine.cloudOpen('dropbox', 'ios-1', false, false)) as { record?: string };

    // iPhone, Drive: the record itself carries the mark.
    const drive = new FakeDrive();
    drive.file = { text, version: 1 };
    const onDrive = await phone(drive);
    const driveView = JSON.parse(await onDrive.engine.cloudOpen('google-drive', 'ios-1', false, false)) as { record?: string };

    expect([web, local].map(days)).toEqual([['2026-10-01'], ['2026-10-01']]);
    expect(dropboxView.record, 'the iPhone opens the Dropbox record').toBeDefined();
    expect(driveView.record, 'the iPhone opens the Drive record').toBeDefined();
    expect(days(JSON.parse(dropboxView.record!) as RoadmapFile)).toEqual(['2026-10-01']);
    expect(days(JSON.parse(driveView.record!) as RoadmapFile)).toEqual(['2026-10-01']);
  });

  it('on Drive, a second copy saved with a mark is merged in, not left out', async () => {
    const drive = withOtherCopy(new FakeDrive(), BOM + JSON.stringify(await recordWith(['2026-10-02'], 'web-2')));
    drive.put(await recordWith(['2026-10-01'], 'web'));
    const answer = drive.answer.bind(drive); // no chat history: this fake has one file, the record
    drive.answer = (url, headers, body, method) => (new URL(url).searchParams.get('q')?.includes('chat-history.json')
      ? { status: 500, headers: {}, body: '' } : answer(url, headers, body, method));
    const { engine } = await phone(drive);
    const view = JSON.parse(await engine.cloudOpen('google-drive', 'ios-1', false, false)) as { record?: string };
    expect(days(JSON.parse(view.record!) as RoadmapFile)).toEqual(['2026-10-01', '2026-10-02']);
  });
});
