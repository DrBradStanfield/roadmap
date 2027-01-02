import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { check, citations } from './retraction-check.mjs';

const study = '10.1000/a(1)';
const other = '10.1000/b';
const update = (type: string) => ({ type, updated: { 'date-parts': [[2026, 1, 2]] } });
const paper = { DOI: study, 'updated-by': [update('retraction')] };
const ok = (...items: unknown[]) => ({ status: 'ok', message: { items } });

function collect(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'citations-'));
  try {
    for (const [file, text] of Object.entries({
      'packages/health-core/src/evidence.ts': '', 'docs/blog/sub/article.md': '',
      'docs/guideline/test.md': '', 'docs/products.md': '', 'roadmap_text.html': '',
      'health_roadmap_algorithm.md': '', ...files,
    })) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    return citations(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function run(files: Record<string, string>, reply: (dois: string[], attempt: number) => unknown, told: Record<string, string[]> = {}) {
  const requests: string[][] = [];
  const headers: unknown[] = [];
  const server = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const params = url.searchParams;
    const dois = params.get('filter')!.split(',').map(value => value.slice(4));
    requests.push(dois);
    headers.push([url.origin + url.pathname, req.headers.get('user-agent'), params.get('select'), Number(params.get('rows'))]);
    const body = reply(dois, requests.length);
    if (body === 'disconnect') throw new TypeError('fetch failed');
    if (body === 503) return new Response(null, { status: 503 });
    return typeof body === 'string' ? new Response(body) : Response.json(body);
  });
  try {
    const result = await check(collect(files), 1, told);
    for (const [i, batch] of requests.entries()) {
      expect(headers[i]).toEqual([
        'https://api.crossref.org/works', 'CitationChecker/1.0', 'DOI,title,update-to,updated-by', batch.length,
      ]);
    }
    return { ...result, requests };
  } finally {
    server.mockRestore();
  }
}

describe('US-07 AC41 monthly citation report', () => {
  it('groups notices by affected work and separates known studies', async () => {
    const result = await run({
      'packages/health-core/src/evidence-extra.ts': 'https://doi.org/10.1000%2FA%281%29/full',
      'docs/products.md': `RETRACTED ${study}`,
      'docs/blog/sub/article.md': `Withdrawn [link](https://doi.org/${other}).`,
      'docs/guideline/test.md': study,
      'roadmap_text.html': `<a href="/${study}">${study}</a>`,
      'health_roadmap_algorithm.md': study,
      'docs/else.md': '10.1000/ignore',
    }, () => ok(
      { DOI: other, 'updated-by': [update('withdrawal')], 'update-to': [{ ...update('retraction'), DOI: study }] },
      { DOI: study.toUpperCase(), 'updated-by': [update('expression_of_concern'), update('retraction')] },
    ), { [other]: ['withdrawal'] });
    expect(result.requests).toEqual([[study, other]]);
    expect(result.code).toBe(1);
    expect(result.lines).toEqual([
      study + '\texpression of concern 2026-01-02, retraction 2026-01-02\t' +
        'docs/guideline/test.md, docs/products.md, health_roadmap_algorithm.md, packages/health-core/src/evidence-extra.ts, roadmap_text.html',
      'Known\t' + other + '\twithdrawal 2026-01-02\tdocs/blog/sub/article.md',
    ]);
  });

  it('does not fail on a known study or treat a notice as the study', async () => {
    const result = await run({ 'docs/products.md': `Retracted: ${study}\n${other}` },
      () => ok(paper, { DOI: other, 'update-to': [{ ...update('retraction'), DOI: study }] }), { [study]: ['retraction'] });
    expect(result.code).toBe(0);
    expect(result.lines).toEqual([`Known\t${study}\tretraction 2026-01-02\tdocs/products.md`]);
  });

  it('batches a clean check and recovers from one HTTP error', async () => {
    const dois = Array.from({ length: 81 }, (_, i) => '10.1000/' + i);
    const result = await run({ 'docs/products.md': dois.join('\n') }, (batch, n) =>
      n === 1 ? 503 : ok(...batch.map(DOI => ({ DOI, 'updated-by': [update('correction')] }))));
    expect(result.requests.map(batch => batch.length)).toEqual([40, 40, 40, 1]);
    expect(result.code).toBe(0);
    expect(result.lines).toEqual([]);
  });

  it('waits longer and asks again while Crossref says it is busy', async () => {
    const result = await run({ 'docs/products.md': other }, (_, n) => n < 4 ? 503 : ok({ DOI: other }));
    expect(result.requests).toHaveLength(4);
    expect(result.code).toBe(0);
  });

  it('asks again for a DOI Crossref does not list, then names it without failing the rest', async () => {
    const result = await run({ 'docs/products.md': `${study}\n${other}` }, (_, n) => n === 1 ? ok(paper) : ok());
    expect(result.requests).toEqual([[study, other], [other]]);
    expect(result.code).toBe(1);
    expect(result.lines).toEqual([`${study}\tretraction 2026-01-02\tdocs/products.md`, `No Crossref record\t${other}\tdocs/products.md`]);
  });

  it('keeps findings when a later batch cannot be read', async () => {
    const rest = Array.from({ length: 40 }, (_, i) => '10.1001/' + i);
    const result = await run({ 'docs/products.md': [study, ...rest].join('\n') }, (batch) => batch.includes(study) ? ok(paper, ...batch.filter(d => d !== study).map(DOI => ({ DOI }))) : 503);
    expect(result.code).toBe(2);
    expect(result.error).toContain('1 of 41');
    expect(result.lines).toEqual([`${study}\tretraction 2026-01-02\tdocs/products.md`]);
  });

  it('a listed concern is known, but a later retraction of the same study is new', async () => {
    const told = { [study]: ['expression of concern'] };
    const ask = (...types: string[]) => run({ 'docs/products.md': study }, () => ok({ DOI: study, 'updated-by': types.map(update) }), told);
    expect((await ask('expression_of_concern')).code).toBe(0);
    expect((await ask('expression_of_concern', 'retraction')).code).toBe(1);
  });

  it('a notice our text gives about one study says nothing about another in the same article', async () => {
    const text = `**Update, January 2027:** the journal has since retracted ${other}.\n${study}`;
    expect((await run({ 'docs/blog/sub/article.md': text }, () => ok(paper, { DOI: other }), { [other]: ['retraction'] })).code).toBe(1);
  });

  it.each([
    [{ 'updated-by': [update('removal')] }, 'removal 2026-01-02'],
    [{ 'updated-by': [update('partial_retraction')] }, 'retraction 2026-01-02'],
    [{ 'updated-by': [update('retration')] }, 'notice "retration" 2026-01-02'],
    [{ title: ['WITHDRAWN: A study'] }, 'title says withdrawn'],
    [{ title: ['[Retracted] A study'] }, 'title says retracted'],
    [{ title: ['RETRACTED ARTICLE: A study'], 'updated-by': [update('corrigendum')] }, 'title says retracted'],
  ])('reports %j', async (item, text) => {
    const result = await run({ 'docs/products.md': study }, () => ok({ DOI: study, ...item }));
    expect(result.code).toBe(1);
    expect(result.lines).toEqual([`${study}\t${text}\tdocs/products.md`]);
  });

  it('does not take an empty answer for a batch of missing studies', async () => {
    const result = await run({ 'docs/products.md': `${study}\n${other}` }, () => ok());
    expect(result.code).toBe(2);
    expect(result.error).toContain('2 of 2');
  });

  it('a record that comes back unreadable is a failure, not a missing record', async () => {
    const result = await run({ 'docs/products.md': `${study}\n${other}` }, (_, n) =>
      n === 1 ? ok({ DOI: other }) : ok({ DOI: study, 'updated-by': [{ type: 'retraction' }] }));
    expect(result.code).toBe(2);
  });

  it.each(['disconnect', '{', {}, ok(paper, paper), ok({ DOI: other }), ok({ DOI: study, 'updated-by': {} }),
    ok({ DOI: study, 'updated-by': [{ type: 'withdrawal' }] })])('rejects an unusable answer %#', async body => {
    const result = await run({ 'docs/products.md': study }, () => body);
    expect(result.requests).toHaveLength(2);
    expect(result.code).toBe(2);
    expect(result.error).toContain('1 of 1');
  });
});
