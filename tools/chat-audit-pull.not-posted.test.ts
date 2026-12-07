/**
 * US-15 AC52: a YouTube fallback or refusal row holds a line the bot never
 * posted. The audit labels it "not posted", so a reviewer does not read it as a
 * reply the viewer saw. Discord and the web did show their line, and keep the
 * plain badge. Synthetic rows, through the tool's --from-existing path.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const row = (id: string, conv: string, platform: string, role: 'user' | 'assistant', over: Record<string, unknown> = {}) => ({
  message_id: id, created_at: '2026-11-03T10:00:00Z', platform, external_id: null, conversation_id: conv, user_id: 'bot',
  role, content: role === 'user' ? 'A synthetic question?' : 'Synthetic line.', model: role === 'assistant' ? 'm' : null,
  input_tokens: 0, output_tokens: 0, discord_message_id: null, is_fallback: false, failure_mode: null, error_detail: null, ...over,
});

let dir: string;
let md: string;
let html: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'chat-audit-'));
  const messages = [
    row('y1', 'yt-fallback', 'youtube', 'user'),
    row('y2', 'yt-fallback', 'youtube', 'assistant', { is_fallback: true, failure_mode: 'api-error' }),
    row('y3', 'yt-refusal', 'youtube', 'user'),
    row('y4', 'yt-refusal', 'youtube', 'assistant', { failure_mode: 'refusal' }),
    row('d1', 'discord-fallback', 'discord', 'user'),
    row('d2', 'discord-fallback', 'discord', 'assistant', { is_fallback: true, failure_mode: 'api-error' }),
    // US-27 AC8: a reply the length step dropped is stored, but its turn's routing row says posted false.
    row('y5', 'yt-dropped', 'youtube', 'user'),
    row('y6', 'yt-dropped', 'youtube', 'assistant'),
    row('y7', 'yt-posted', 'youtube', 'user'),
    row('y8', 'yt-posted', 'youtube', 'assistant'),
    // US-27 AC6: a kept answer withdrawn later has its routing row set back to posted false.
    row('y9', 'yt-withdrawn', 'youtube', 'user'),
    row('y10', 'yt-withdrawn', 'youtube', 'assistant'),
  ];
  const routed = (id: string, conv: string, context: Record<string, unknown>) => ({
    created_at: '2026-11-03T10:00:00Z', message_id: id, conversation_id: conv, user_id: 'bot', message: null, router_context: { platform: 'youtube', ...context },
    is_fallback: false, failure_mode: null, matched_handles: [], router_latency_ms: 1, router_cache_hit: true, router_error: null, router_raw: null, classification: 'ROUTE', router_skipped: false,
  });
  writeFileSync(join(dir, 'messages.json'), JSON.stringify(messages));
  writeFileSync(join(dir, 'routing.json'), JSON.stringify([
    routed('y6', 'yt-dropped', { posted: false, skipReason: 'REPLY_OVER_CAP' }),
    routed('y8', 'yt-posted', { posted: true, skipReason: null }),
    routed('y10', 'yt-withdrawn', { posted: false, skipReason: 'kept answer withdrawn: expired' }),
  ]));
  const r = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'tools/chat-audit-pull.ts', '--from-existing', dir], {
    cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', TZ: 'UTC' },
  });
  if (r.status !== 0) throw new Error(`chat-audit-pull exited ${r.status}: ${r.stderr}`);
  md = readFileSync(join(dir, 'conversations.md'), 'utf8');
  html = readFileSync(join(dir, 'conversations.html'), 'utf8');
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('US-15 AC52: chat-audit-pull labels a YouTube fallback or refusal as not posted', () => {
  it('in conversations.md', () => {
    expect(md).toContain('⚠️ FALLBACK · not posted');
    expect(md).toContain('⚠️ REFUSAL · not posted');
    // Discord posted its fallback line: one plain FALLBACK, no "not posted".
    expect(md.match(/⚠️ FALLBACK$/gm)?.length).toBe(1);
    expect(md.match(/not posted/gi)?.length).toBe(4);
  });

  it('labels a reply the length step dropped as not posted, with its reason, and a posted one plainly (US-27 AC8)', () => {
    expect(md).toContain('**Assistant** · ⚠️ NOT POSTED · REPLY_OVER_CAP');
    expect(html).toContain('>NOT POSTED · REPLY_OVER_CAP</span>');
    expect(md.match(/NOT POSTED/g)?.length).toBe(2);
  });

  it('labels a withdrawn kept answer as not posted, with its reason (US-27 AC6)', () => {
    expect(md).toContain('**Assistant** · ⚠️ NOT POSTED · kept answer withdrawn: expired');
    expect(html).toContain('>NOT POSTED · kept answer withdrawn: expired</span>');
  });

  it('in conversations.html', () => {
    expect(html).toContain('>FALLBACK · not posted</span>');
    expect(html).toContain('>REFUSAL · not posted</span>');
    expect(html).toContain('>FALLBACK</span>');
  });
});
