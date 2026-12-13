// US-07 AC1. Reviewers judge the reason and the clinical meaning.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const page = 'roadmap_text.html';
const algorithm = 'health_roadmap_algorithm.md';
const evidence = 'packages/health-core/src/evidence*.ts';
const sources = [algorithm, evidence, page];

function checkCitations(html) {
  const doc = JSDOM.fragment(html);
  const heading = doc.querySelector('#references');
  const list = heading?.nextElementSibling;
  if (!list?.matches('ol:not([reversed])') || list.start !== 1 || !list.children.length ||
      [...list.children].some(item => !item.matches('li:not([value])') || !item.textContent.trim())) {
    return ['Expected a nonempty ordered reference list numbered from 1.'];
  }

  // Only the article cites this edition. The changelog describes earlier editions.
  doc.querySelectorAll('script, style').forEach(node => node.remove());
  const article = doc.ownerDocument.createRange();
  article.selectNodeContents(doc);
  article.setEndBefore(heading);
  const text = article.toString();
  const count = list.children.length;
  const groups = [...text.matchAll(/\[([^\[\]]*)\]/g)];
  if (!groups.length || groups.length * 2 !== text.match(/[\[\]]/g)?.length) {
    return ['Expected bracketed citation numbers in the article.'];
  }
  for (const [index, [, group]] of groups.entries()) {
    for (const part of group.split(',')) {
      const match = /^([1-9]\d*)(?:\s*[-–]\s*([1-9]\d*))?$/.exec(part.trim());
      const first = Number(match?.[1]);
      const last = Number(match?.[2] ?? first);
      if (!match || last < first || last > count) {
        return [`Invalid citation in group ${index + 1}. Expected numbers from 1 to ${count}.`];
      }
    }
  }
  return [];
}

export function checkClinicalSync(changedFiles, trailers, html) {
  const paths = changedFiles.map(path =>
    /^packages\/health-core\/src\/evidence[^/]*\.ts$/.test(path) && !path.endsWith('.test.ts') ? evidence : path);
  const missing = sources.filter(name => !paths.includes(name));
  const errors = checkCitations(html);
  if (missing.length && missing.length < sources.length && !/^clinical-sync-skip:[ \t]*\S/im.test(trailers)) {
    errors.push(`Missing ${missing.join(', ')}. Explain why in a "clinical-sync-skip: <reason>" line, ` +
      'the last paragraph of a commit message.');
  }
  return errors;
}

// Both sides resolved, so a start through a symlinked folder still runs (as tools/get-plan.ts does).
const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  const base = process.argv[2];
  if (process.argv.length !== 3 || !/^[0-9a-f]{40}$/.test(base)) {
    console.error('Usage: npm run check:clinical-sync -- <base commit SHA>');
    process.exitCode = 2;
  } else {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const hasHistory = () => { try { git('merge-base', base, 'HEAD'); return true; } catch { return false; } };
    // The diff runs from the merge base, so changes the base made since are not counted. Include both paths of a rename.
    const errors = hasHistory()
      ? checkClinicalSync(git('diff', '--no-renames', '--name-only', '-z', `${base}...HEAD`, '--').split('\0'),
        git('log', '--format=%(trailers:key=clinical-sync-skip)', `${base}..HEAD`, '--'), readFileSync(page, 'utf8'))
      : [`Base commit ${base} or its merge base with HEAD is not in this clone. ` +
        'The check needs the history from the merge base to HEAD (in CI, a checkout with fetch-depth: 0).'];
    for (const error of errors) console.error(error);
    process.exitCode = errors.length ? 1 : 0;
  }
}
