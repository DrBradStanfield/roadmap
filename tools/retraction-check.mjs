#!/usr/bin/env node
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { doiMatches } from './doi-matches.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORKS = 'https://api.crossref.org/works';
const BATCH = 40;

// Notices our text already tells the reader about. A new kind of notice on the same study is still reported.
const TOLD = {
  '10.1016/j.fertnstert.2003.11.041': ['expression of concern'],
  '10.1016/j.jacadv.2025.101686': ['expression of concern', 'retraction'],
  '10.1017/s0007114519003416': ['expression of concern'],
  '10.1038/srep12770': ['retraction'],
  '10.1155/2014/798957': ['expression of concern'],
  '10.2147/dmso.s27665': ['retraction'],
  '10.2337/diacare.26.12.3215': ['expression of concern'],
};

function* documents(root, dir) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* documents(root, path);
    if (entry.isFile()) yield path;
  }
}

function sources(root) {
  const src = 'packages/health-core/src';
  const evidence = readdirSync(join(root, src)).filter(name => /^evidence.*\.ts$/.test(name));
  if (!evidence.length) throw new Error('Missing evidence files');
  return [
    ...evidence.map(name => join(src, name)),
    'roadmap_text.html', 'health_roadmap_algorithm.md', 'docs/products.md',
    ...documents(root, 'docs/guideline'),
    ...documents(root, 'docs/blog'),
  ].sort();
}

export function citations(root = ROOT) {
  const studies = new Map();
  for (const file of sources(root)) {
    for (const line of readFileSync(join(root, file), 'utf8').split('\n')) {
      for (const { doi } of doiMatches(line).matches) studies.set(doi, (studies.get(doi) ?? new Set()).add(file));
    }
  }
  return studies;
}

function noticeDate(updated) {
  const parts = updated?.['date-parts']?.[0];
  if (Array.isArray(parts) && parts.length >= 1 && parts.length <= 3 && parts.every(Number.isInteger)) {
    const [year, month = 1, day = 1] = parts;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year >= 1000 && year <= 9999 && date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      return parts.map(n => String(n).padStart(2, '0')).join('-');
    }
  }
  const iso = updated?.['date-time'];
  if (typeof iso === 'string' && /^\d{4}-\d\d-\d\dT/.test(iso) && Number.isFinite(Date.parse(iso))) {
    return iso.slice(0, 10);
  }
  throw new Error('Missing or invalid notice date');
}

const kinds = new Map([
  ['retraction', 'retraction'],
  ['expression of concern', 'expression of concern'],
  ['withdrawal', 'withdrawal'],
  ['withdrawn', 'withdrawal'],
  ['removal', 'removal'],
  ['partial retraction', 'retraction'],
]);
const harmless = /^(correction|corrected|corrigendum|erratum|err|addendum|clarification|comment|new (version|edition)|version of record)\b/;

function notices(item) {
  if ('title' in item && (!Array.isArray(item.title) || item.title.some(t => typeof t !== 'string'))) {
    throw new Error('Invalid title');
  }
  const found = [];
  for (const key of ['updated-by', 'update-to']) {
    if (!(key in item)) continue;
    if (!Array.isArray(item[key])) throw new Error('Invalid updates');
    for (const update of item[key]) {
      if (typeof update?.type !== 'string' || !update.type.trim()) throw new Error('Invalid notice');
      const type = update.type.toLowerCase().trim().replace(/[-_ ]+/g, ' ');
      if (harmless.test(type)) continue;
      const kind = kinds.get(type) ?? `notice "${type}"`;
      // A notice points to the affected work. The reverse link lives on the study.
      const target = key === 'update-to' ? update.DOI : item.DOI;
      if (typeof target !== 'string' || !/^10\.\d{4,9}\/\S+$/.test(target)) throw new Error('Invalid target');
      found.push({ doi: target.toLowerCase(), kind, text: `${kind} ${noticeDate(update.updated)}` });
    }
  }
  const doi = item.DOI.toLowerCase();
  const title = /^\W*(retracted|withdrawn|removed)( article)?\s*([:.\])]|$)/i.exec(item.title?.[0] ?? '')?.[1].toLowerCase();
  if (title && !found.some(notice => notice.doi === doi)) found.push({ doi, kind: title, text: `title says ${title}` });
  return found;
}

async function request(dois) {
  const url = new URL(WORKS);
  url.searchParams.set('filter', dois.map(doi => 'doi:' + doi).join(','));
  url.searchParams.set('select', 'DOI,title,update-to,updated-by');
  url.searchParams.set('rows', String(dois.length));
  const response = await fetch(url, {
    headers: { 'User-Agent': 'CitationChecker/1.0' },
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  const body = await response.json();
  const items = body?.message?.items;
  if (body?.status !== 'ok' || !Array.isArray(items)) throw new Error('Invalid Crossref response');
  const records = new Map();
  for (const item of items) {
    const doi = item?.DOI?.toLowerCase();
    if (!dois.includes(doi) || records.has(doi)) throw new Error('Unexpected or duplicate DOI');
    records.set(doi, item);
  }
  return records;
}

async function checkBatch(dois, delay, findings) {
  const pending = new Set(dois);
  const silent = new Set();
  let reason = '';
  let tries = 2;
  for (let attempt = 0; attempt < tries && pending.size; attempt++) {
    await pause(attempt < 2 ? delay : delay * 20 * attempt);
    try {
      const asked = [...pending];
      const records = await request(asked);
      for (const doi of asked) if (!records.has(doi)) silent.add(doi);
      for (const [doi, item] of records) {
        silent.delete(doi);
        try {
          for (const notice of notices(item)) {
            const updates = findings.get(notice.doi) ?? new Map();
            updates.set(notice.text, notice.kind);
            findings.set(notice.doi, updates);
          }
          pending.delete(doi);
        } catch (error) {
          reason = error.message;
        }
      }
    } catch (error) {
      reason = error instanceof SyntaxError ? 'Invalid JSON' : error.message;
      if (/^HTTP (429|5)/.test(reason)) tries = 4;
    }
  }
  // A whole batch with no record is a broken answer, not 40 missing studies.
  if (dois.length > 1 && silent.size === dois.length) return { missing: dois.length, reason: 'Empty Crossref answer', unlisted: [] };
  const unlisted = [...silent].filter(doi => pending.delete(doi));
  return { missing: pending.size, reason, unlisted };
}

export async function check(studies, delay = 500, told = TOLD) {
  const dois = [...studies.keys()].sort();
  const findings = new Map();
  const errors = new Set();
  const unlisted = [];
  let missing = 0;
  for (let i = 0; i < dois.length; i += BATCH) {
    const result = await checkBatch(dois.slice(i, i + BATCH), delay, findings);
    missing += result.missing;
    unlisted.push(...result.unlisted);
    if (result.missing) errors.add(result.reason);
  }

  const fresh = [];
  const known = [];
  for (const doi of dois) {
    const updates = findings.get(doi);
    if (!updates) continue;
    const line = [doi, [...updates.keys()].sort().join(', '), [...studies.get(doi)].join(', ')].join('\t');
    if ([...updates.values()].every(kind => told[doi]?.includes(kind))) known.push('Known\t' + line);
    else fresh.push(line);
  }
  const lines = [...fresh, ...known, ...unlisted.map(doi => `No Crossref record\t${doi}\t${[...studies.get(doi)].join(', ')}`)];
  if (!dois.length) return { code: 2, lines, error: 'No DOIs collected' };
  if (missing) return { code: 2, lines, error: `Could not check ${missing} of ${dois.length} DOIs (${[...errors].join(', ')})` };
  return { code: fresh.length ? 1 : 0, lines, error: '' };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const result = await check(citations());
    for (const line of result.lines) console.log(line);
    if (result.error) console.error(result.error);
    process.exitCode = result.code;
  } catch (error) {
    console.error('Could not collect citations:', error.message);
    process.exitCode = 2;
  }
}
