/**
 * CLAUDE.md and docs/deploy-runbook.md are what an agent or Brad follows to
 * rebuild and deploy. Three references in them had gone stale: a blog script
 * deleted in c024c08b, the widget's app-block.liquid path (it lives in
 * blocks/), and `shopify app deploy --force`, a flag the CLI that deploy.yml
 * pins (4.9.4) rejects ("Nonexistent flag: --force"). Housekeeping (no
 * user-facing behaviour): the docs name what exists and the flag CI uses.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = ['CLAUDE.md', 'docs/deploy-runbook.md'];
// Everything else that tells a reader how the Shopify deploy is run.
const FLAG_DOCS = [...DOCS, 'docs/architecture-v2/ops-deployment.md', 'docs/reference.md', 'widget-src/vite.config.shopify-prod.ts'];
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8').split('\n');

// Paths in this repo's scripts/ and extensions/ named inside `code` spans.
function namedPaths(doc: string): { line: number; path: string }[] {
  const out: { line: number; path: string }[] = [];
  read(doc).forEach((text, i) => {
    for (const [, span] of text.matchAll(/`([^`]+)`/g)) {
      for (const [path] of span.matchAll(/\b(?:scripts|extensions)\/[\w./-]+\.\w+/g)) out.push({ line: i + 1, path });
    }
  });
  return out;
}

describe('deploy docs name what exists', () => {
  it.each(DOCS)('%s: every scripts/ and extensions/ file it names exists', (doc) => {
    const named = namedPaths(doc);
    expect(named.length).toBeGreaterThan(0);
    const missing = named.filter(({ path }) => !existsSync(join(ROOT, path))).map(({ line, path }) => `${doc}:${line} ${path}`);
    expect(missing).toEqual([]);
  });

  it('the Shopify deploy commands use the flag deploy.yml uses, not --force', () => {
    const workflow = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
    expect(workflow).toMatch(/shopify app deploy --allow-updates/);
    // Each command as written: from `shopify app deploy` (or the diagram's bare
    // `deploy --flag`) to the end of its code span or line.
    const commands = FLAG_DOCS.flatMap((doc) =>
      read(doc).flatMap((text, i) =>
        [...text.matchAll(/shopify app deploy[^`\n]*|\bdeploy --[\w-]+/g)].map(([c]) => `${doc}:${i + 1} ${c.trim()}`)),
    );
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter((c) => /--force\b/.test(c))).toEqual([]);
  });

  it('US-46 AC19a: the manual Fly deploys name the configs and strategy deploy.yml uses', () => {
    const deploys = (file: string) => [...read(file).join('\n').matchAll(/\bfly(?:ctl)? deploy -c (fly\S*\.toml[^\\\n]*)/g)].map(([, args]) => args.trim());
    expect(deploys('.github/workflows/deploy.yml')).toEqual(['fly.toml --strategy canary', 'fly.edu.toml --strategy canary']);
    expect(deploys('docs/deploy-runbook.md')).toEqual(deploys('.github/workflows/deploy.yml'));
  });

  it('US-46 AC19b: the manual deploy publishes to both stores as deploy.yml does, after the shared-docs check, and the rollback names both servers', () => {
    const [workflow, book] = ['.github/workflows/deploy.yml', 'docs/deploy-runbook.md'].map((file) => read(file).map((l) => l.trim()));
    const ci = workflow.flatMap((l) => l.match(/^run: (shopify app deploy .*)$/)?.[1] ?? []);
    expect(ci).toEqual(['shopify.app.toml', 'shopify.app.edu.toml'].map((config) => `shopify app deploy --allow-updates --config ${config}`));
    // Pasted into zsh, a comment after a command becomes its arguments. Comment lines need the option on, set by its
    // own earlier paste: zsh reads a whole paste before it runs any of it.
    expect(book.filter((l) => /^(inrel|gh|fly|git) .*\s#/.test(l))).toEqual([]);
    const [option, zero] = [book.indexOf('setopt interactivecomments'), book.findIndex((l) => l.startsWith('# 0. '))];
    expect(option).toBeGreaterThan(-1);
    expect(book.slice(option, zero)).toContain('```');
    const steps = book.flatMap((l) => l.match(/^inrel && (.*)$/)?.[1] ?? []);
    expect(steps.filter((c) => c.includes('shopify app deploy'))).toEqual(ci);
    const check = steps.findIndex((c) => c.includes('sync-shared-docs.mjs --check'));
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(steps.findIndex((c) => /shopify app deploy|fly deploy/.test(c)));
    const image = (config: string) => `fly deploy --image registry.fly.io/${read(config).join('\n').match(/^app = ["'](.+)["']/m)?.[1]}:deployment-<id> -c ${config} --strategy canary`;
    expect(steps.filter((c) => c.includes('--image'))).toEqual(['fly.toml', 'fly.edu.toml'].map(image));
  });

  it('US-46 AC19c: the docs have one way to publish the store pages: each command names its config, and none switches the active one', () => {
    // The sentences that name a command without telling anyone to run it. Each is taken out once, however its lines wrap; any other mention counts as a step.
    const named = [
      '(`shopify app deploy` refuses while any worktree',
      '`shopify app deploy` without `--config` targets',
      'the last `shopify app config use` set in that folder',
      'Do not use `npm run deploy`',
      'then one `shopify app deploy` for each config',
      '`shopify app deploy` needs `--allow-updates`',
      '`shopify app deploy` without `--config`, which is also what `npm run deploy` runs, targets the config last set with `config use` in that folder',
    ];
    const steps = (doc: string) => {
      const text = named.reduce((t, sentence) => t.replace(new RegExp(sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')), ''), read(doc).map((l) => l.trim()).join('\n'));
      return [...text.matchAll(/(?:shopify app deploy|npm run deploy|config\s+use|config:use)\b[^`\n]*/g)].map(([c]) => c.trim());
    };
    expect(steps('docs/deploy-runbook.md')).toEqual(['shopify.app.toml', 'shopify.app.edu.toml'].map((config) => `shopify app deploy --allow-updates --config ${config}`));
    for (const doc of ['docs/architecture-v2/ops-deployment.md', 'docs/architecture-v2/teardown-rejected-gotchas.md', 'docs/gotchas/shopify.md']) expect(steps(doc), doc).toEqual([]);
  });
});
