#!/usr/bin/env node
// Saves what the registry says a DOI is, for tools/doi-record.test.ts (US-07 AC40).
// Usage: node tools/doi-record.mjs '<doi>' ['<doi>' ...]
// It sends the DOI and nothing else, and needs no key.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const RECORDS = fileURLToPath(new URL('./doi-records.tsv', import.meta.url));
const TITLE_LENGTH = 80;

/** @typedef {{ author: string, year: string, title: string }} DoiRecord */

/**
 * One line per DOI, sorted: DOI, first author, year, start of the title.
 * @returns {Map<string, DoiRecord>}
 */
export function readRecords(file = RECORDS) {
  const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line.startsWith('10.'));
  return new Map(lines.map((line) => {
    const [doi = '', author = '', year = '', title = ''] = line.split('\t');
    return [doi, { author, year, title }];
  }));
}

/** @param {unknown} text */
const plain = (text) => String(text ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&\w+;/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * doi.org passes the question to the registry that holds the DOI: Crossref, DataCite or a smaller one.
 * @param {string} doi
 * @param {typeof fetch} get
 * @returns {Promise<DoiRecord | null>} null when no registry knows the DOI
 */
async function lookUp(doi, get) {
  const answer = await get(`https://doi.org/${encodeURIComponent(doi)}`, {
    headers: { Accept: 'application/vnd.citationstyles.csl+json' }, signal: AbortSignal.timeout(20_000),
  });
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error(`the registry answered ${answer.status}`);
  const paper = await answer.json();
  const first = paper.author?.[0];
  const date = paper['published-print'] ?? paper.issued;
  const title = plain([paper.title].flat()[0]);
  return {
    author: plain(first?.family || first?.literal || first?.name),
    year: plain(date?.['date-parts']?.[0]?.[0]),
    title: title.length > TITLE_LENGTH ? title.slice(0, title.lastIndexOf(' ', TITLE_LENGTH)) : title,
  };
}

/**
 * @param {string[]} dois
 * @param {string} [file]
 * @param {typeof fetch} [get]
 * @returns {Promise<boolean>} true when every DOI has its record
 */
export async function saveRecords(dois, file = RECORDS, get = fetch) {
  const records = readRecords(file);
  let complete = dois.length > 0;
  for (const [i, asked] of dois.entries()) {
    const doi = asked.toLowerCase().replace(/^\D*(?=10\.)/, '');
    if (i) await new Promise((done) => setTimeout(done, 200));
    try {
      const record = await lookUp(doi, get);
      if (record) {
        records.set(doi, record);
        console.log(`${doi} is ${record.author || 'no named author'} ${record.year}, ${record.title}`);
        continue;
      }
      console.error(`No registry knows ${doi}. Correct the DOI in the text.`);
    } catch (error) {
      console.error(`${doi} was not looked up: ${error instanceof Error ? error.message : error}. Run the command again later.`);
    }
    complete = false;
  }
  const lines = [...records].map(([doi, r]) => [doi, r.author, r.year, r.title].join('\t')).sort();
  writeFileSync(file, lines.map((line) => `${line}\n`).join(''));
  return complete;
}

const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  const dois = process.argv.slice(2);
  if (!dois.length) console.error("usage: node tools/doi-record.mjs '<doi>' ['<doi>' ...]");
  if (!await saveRecords(dois)) process.exitCode = 1;
}
