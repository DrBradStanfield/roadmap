/**
 * US-77 AC15/AC16: the iPhone app's record composition and words stay on the server. The browser's chat files
 * (chat-context.ts, run-roadmap.ts, chat-tools.ts: the widget and the Pages chat bundle them) never reach
 * record-plan.ts or chat-record-wording.ts, and their bundle holds none of the record words. The server passes the
 * record composer in (api.chat.ts), chosen by its attestation marker.
 */
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { RECORD_PROMPT_SWAPS } from './chat-record-wording';

const SRC = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SRC, '../../..');

describe('US-77 AC15/AC16: the record composition is server-only', () => {
  it.each(['chat-context.ts', 'run-roadmap.ts', 'chat-tools.ts'])('%s bundles without the record plan or its words', async (file) => {
    const result = await build({
      entryPoints: [join(SRC, file)], bundle: true, write: false, metafile: true, logLevel: 'silent',
      absWorkingDir: ROOT, platform: 'neutral', format: 'esm', mainFields: ['module', 'main'],
    });
    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.some((p) => p.endsWith('/record-plan.ts'))).toBe(false);
    expect(inputs.some((p) => p.endsWith('/chat-record-wording.ts'))).toBe(false);
    const text = result.outputFiles[0].text;
    for (const [, words] of RECORD_PROMPT_SWAPS) expect(text).not.toContain(words.slice(0, 40));
  });
});
