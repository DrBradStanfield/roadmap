#!/usr/bin/env tsx

import './model-only-network'; // First, so it is in force before the bot's code loads.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { printBeforePaying } from './anthropic-messages';
import { escapeHtml } from './escape-html.mjs';
import { filterThread, loadVideoBody, runPipeline } from '../app/lib/youtube-bot-pipeline.server';
import { YOUTUBE_MODEL } from '../packages/health-core/src/models';
import { extractVideoId, isOwnName, type DryRunResult, type YouTubeComment } from './youtube-comment-dryrun-rules';
import { positiveInt } from './search-knowledge';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const CLAUDE_BUSINESS_TOOLS = '/Users/bradstanfield/Documents/claude_business.nosync/tools';


const args = process.argv.slice(2);

const videoArg = args.find(a => !a.startsWith('--')) ?? '';
const countArg = (flag: string, defaultValue: string) => {
  try {
    return positiveInt(flag, args.includes(flag) ? args[args.indexOf(flag) + 1] : defaultValue);
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    process.exit(1);
  }
};
const limit = countArg('--limit', '50');
const concurrency = countArg('--concurrency', '3');

if (!videoArg) {
  console.error('Usage: npx tsx tools/youtube-comment-dryrun.ts <videoUrlOrId> [--limit 50] [--concurrency 3]');
  process.exit(1);
}

const VIDEO_ID = extractVideoId(videoArg);

const apiKey = process.env.ANTHROPIC_TEST_API_KEY || process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error('Error: ANTHROPIC_TEST_API_KEY or ANTHROPIC_API_KEY must be set');
  process.exit(1);
}
const usingTestKey = !!process.env.ANTHROPIC_TEST_API_KEY;
// The bot's calls read this name first.
process.env.ANTHROPIC_API_KEY_YOUTUBE = apiKey;

type Video = NonNullable<ReturnType<typeof loadVideoBody>>;

function loadVideo(videoId: string): Video {
  const video = loadVideoBody(videoId);
  if (!video) {
    throw new Error(`No blog post found for video ${videoId}: no entry in docs/blog/index.json has a 'youtube:' field with this video, or its article file is missing.`);
  }
  return video;
}


function fetchComments(videoId: string, count: number): YouTubeComment[] {
  const result = spawnSync('node', [
    path.join(CLAUDE_BUSINESS_TOOLS, 'youtube-analytics.js'),
    'comments',
    videoId,
    '--count',
    String(count),
  ], { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 });

  if (result.status !== 0) {
    throw new Error(`YouTube fetch failed: ${result.stderr}\n${result.stdout}`);
  }

  // The tool prints human-readable output to stdout and JSON to stderr.
  const stderr = result.stderr;
  const jsonStart = stderr.indexOf('[');
  if (jsonStart === -1) throw new Error(`No JSON found in YouTube tool stderr:\n${stderr}`);
  const jsonText = stderr.slice(jsonStart);
  return JSON.parse(jsonText) as YouTubeComment[];
}


// Everything the bot does to a new comment up to the post itself. Nothing here can post or store.
async function processOne(c: YouTubeComment, video: Video): Promise<DryRunResult> {
  // Dated now: the bot meets a comment when it is new, and the preview also reads older ones.
  const thread = { topLevelCommentId: 'dry-run', videoId: VIDEO_ID, authorDisplayName: c.author, authorChannelId: null, text: c.text, publishedAt: new Date().toISOString() };
  const filter = isOwnName(c.author) ? { pass: false, reason: "Brad's own comment" } : filterThread(thread);
  if (!filter.pass) return { comment: c, filtered: true, willPost: false, skipReason: `filtered: ${filter.reason}` };

  const outcome = await runPipeline(thread, video.entry, video.body);
  return {
    comment: c, filtered: false,
    classification: outcome.classification,
    routerHandles: outcome.routerHandles,
    routerError: outcome.routerResult?.error,
    // A skipped answer is shown too. A failed call only has the bot's stock line.
    reply: outcome.replyText ?? (outcome.failureMode ? undefined : outcome.completion?.content),
    replyError: outcome.failureMode,
    willPost: outcome.posted,
    skipReason: outcome.skipReason,
  };
}

async function runAll(comments: YouTubeComment[], video: Video): Promise<DryRunResult[]> {
  const queue = [...comments];
  const out: DryRunResult[] = [];
  let done = 0;
  async function worker() {
    while (queue.length > 0) {
      const c = queue.shift();
      if (!c) break;
      const r = await processOne(c, video);
      out.push(r);
      done++;
      process.stdout.write(`\r  ${done}/${comments.length} comments processed`);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  process.stdout.write('\n');
  out.sort((a, b) => comments.indexOf(a.comment) - comments.indexOf(b.comment));
  return out;
}


function renderHTML(results: DryRunResult[], video: Video): string {
  const totalComments = results.length;
  const willPost = results.filter(r => r.willPost).length;
  const filtered = results.filter(r => r.filtered).length;
  const silentSkips = results.filter(r => r.skipReason?.startsWith('classifier=')).length;
  const llmSkips = results.filter(r => r.skipReason?.includes('SKIP_NO_REPLY')).length;
  const errors = results.filter(r => r.replyError || r.routerError).length;

  const classifierColor = (c?: string) => {
    if (c === 'ROUTE') return '#2b5fb0';
    if (c === 'PRODUCT') return '#a06030';
    if (c === 'ACCOUNT') return '#a06030';
    if (c === 'ERROR') return '#c0392b';
    return '#888';
  };

  const rowHtml = (r: DryRunResult, idx: number) => {
    const c = r.comment;
    const replyHtml = r.reply
      ? `<div class="reply ${r.willPost ? 'will-post' : 'will-skip'}">${escapeHtml(r.reply)}</div>`
      : '<div class="reply none"><em>(no reply generated)</em></div>';
    const skipBadge = r.willPost
      ? '<span class="badge will-post-badge">WILL POST</span>'
      : `<span class="badge skip-badge">SKIP — ${escapeHtml(r.skipReason ?? 'unknown')}</span>`;
    const classBadge = r.classification
      ? `<span class="badge" style="background:${classifierColor(r.classification)};color:white">${r.classification}</span>`
      : '';
    const handlesHtml = r.routerHandles && r.routerHandles.length > 0
      ? `<div class="handles">router handles: ${r.routerHandles.map(h => `<code>${escapeHtml(h)}</code>`).join(', ')}</div>`
      : '';
    return `
      <li class="comment" data-will-post="${r.willPost ? '1' : '0'}">
        <div class="comment-header">
          <span class="idx">#${idx + 1}</span>
          <span class="author">${escapeHtml(c.author)}</span>
          <span class="meta">${c.likes}♥ · ${c.replyCount} replies · ${c.publishedAt}</span>
          ${classBadge}
          ${skipBadge}
        </div>
        <div class="comment-text">${escapeHtml(c.text)}</div>
        ${handlesHtml}
        ${replyHtml}
      </li>`;
  };

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/>
<title>YouTube dry-run: ${escapeHtml(video.entry.title)}</title>
<style>
  body { font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif; margin: 0; padding: 24px; max-width: 1100px; color: #1a1a1a; background: #fafafa; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  h2 { font-size: 16px; margin: 32px 0 12px; }
  .subtitle { color: #555; margin-bottom: 16px; }
  .summary { background: #fff; border: 1px solid #ddd; padding: 12px 16px; border-radius: 6px; margin-bottom: 24px; }
  .summary-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px 16px; margin-top: 8px; }
  .summary-grid div { font-size: 13px; }
  .summary-grid strong { display: block; font-size: 18px; }
  .controls { background: #fff; border: 1px solid #ddd; padding: 8px 12px; border-radius: 6px; margin-bottom: 16px; }
  .controls label { margin-right: 16px; font-size: 13px; cursor: pointer; }
  ul.comments { list-style: none; padding: 0; margin: 0; }
  li.comment { background: #fff; border: 1px solid #ddd; border-radius: 6px; padding: 12px 16px; margin-bottom: 12px; }
  li.comment[data-will-post="0"] { opacity: 0.65; }
  .comment-header { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 6px; }
  .idx { color: #888; font-family: ui-monospace, monospace; font-size: 12px; }
  .author { font-weight: 600; }
  .meta { color: #888; font-size: 12px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; }
  .will-post-badge { background: #2f7a4d; color: white; }
  .skip-badge { background: #eee; color: #555; font-weight: 400; }
  .comment-text { white-space: pre-wrap; font-size: 14px; color: #333; margin: 4px 0 6px; padding: 6px 10px; background: #f5f5f5; border-radius: 4px; }
  .handles { font-size: 12px; color: #555; margin-bottom: 4px; }
  .handles code { background: #eef4fc; padding: 1px 5px; border-radius: 3px; font-size: 11px; }
  .reply { white-space: pre-wrap; padding: 8px 12px; border-radius: 4px; font-size: 14px; line-height: 1.55; margin-top: 6px; }
  .reply.will-post { background: #e9f4ec; border-left: 3px solid #2f7a4d; }
  .reply.will-skip { background: #f8f4eb; border-left: 3px solid #b06a2b; color: #555; }
  .reply.none { background: #f5f5f5; color: #888; }
</style>
</head><body>
<h1>YouTube comment dry-run</h1>
<div class="subtitle">Video: <a href="https://youtu.be/${VIDEO_ID}">${escapeHtml(video.entry.title)}</a> · Blog: <code>${escapeHtml(video.entry.handle)}.md</code> · Model: ${YOUTUBE_MODEL}</div>

<div class="summary">
  <strong>Summary</strong>
  <div class="summary-grid">
    <div><strong>${totalComments}</strong>total fetched</div>
    <div><strong>${willPost}</strong>would post</div>
    <div><strong>${filtered}</strong>filtered out</div>
    <div><strong>${silentSkips}</strong>silent skips</div>
    <div><strong>${llmSkips}</strong>LLM-skips</div>
    <div><strong>${errors}</strong>errors</div>
  </div>
</div>

<div class="controls">
  <label><input type="checkbox" id="show-skipped" checked> Show skipped</label>
  <label><input type="checkbox" id="show-posted" checked> Show would-post</label>
</div>

<ul class="comments">
${results.map((r, i) => rowHtml(r, i)).join('')}
</ul>

<script>
  const showSkipped = document.getElementById('show-skipped');
  const showPosted = document.getElementById('show-posted');
  function apply() {
    document.querySelectorAll('li.comment').forEach(li => {
      const wp = li.dataset.willPost === '1';
      li.style.display = (wp ? showPosted.checked : showSkipped.checked) ? '' : 'none';
    });
  }
  showSkipped.addEventListener('change', apply);
  showPosted.addEventListener('change', apply);
</script>
</body></html>`;
}


async function main() {
  const RESET = '\x1b[0m', BOLD = '\x1b[1m', GREY = '\x1b[90m';
  console.log(`${BOLD}=== YouTube comment dry-run ===${RESET}`);
  console.log(`Video ID:     ${VIDEO_ID}`);
  console.log(`Using ${usingTestKey ? 'ANTHROPIC_TEST_API_KEY (test workspace)' : 'ANTHROPIC_API_KEY (production key — billing shared with prod)'}`);

  console.log(`${GREY}Looking up blog post...${RESET}`);
  const video = loadVideo(VIDEO_ID);
  console.log(`  Matched: ${video.entry.handle}.md ("${video.entry.title}")`);

  console.log(`${GREY}Fetching comments (max ${limit})...${RESET}`);
  const allComments = fetchComments(VIDEO_ID, limit);
  const comments = allComments.slice(0, limit);
  console.log(`  Fetched ${allComments.length} top-level comments (using first ${comments.length})`);

  await printBeforePaying(`${GREY}Running pipeline (concurrency=${concurrency})...${RESET}\n`);
  const results = await runAll(comments, video);

  const outDir = path.join(REPO_ROOT, 'tools/output');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `youtube-dryrun-${VIDEO_ID}.html`);
  fs.writeFileSync(outPath, renderHTML(results, video));

  const willPost = results.filter(r => r.willPost).length;
  console.log(`\n${BOLD}=== Results ===${RESET}`);
  console.log(`  Comments processed: ${results.length}`);
  console.log(`  Would post:         ${willPost}`);
  console.log(`  Would skip:         ${results.length - willPost}`);
  console.log(`\nReport: ${outPath}`);
  console.log(`Open with: open "${outPath}"`);
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
