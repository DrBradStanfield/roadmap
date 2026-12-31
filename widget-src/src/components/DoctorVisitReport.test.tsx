// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { full, name, typed } from '@roadmap/health-core/visit-report.fixtures';
import { empty, now } from '@roadmap/health-core/medication-provider.fixtures';
import { QUESTION_CARDS } from '@roadmap/health-core/library/question-cards';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { reportLabels as L } from '@roadmap/health-core/report-labels';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { RoadmapStore } from '../storage/roadmap-store';
import { getReportHtml } from '../lib/report-html';
import { DoctorVisitReport } from './DoctorVisitReport';

afterEach(cleanup);

vi.mock('../styles/doctor-visit.css?raw', async () => ({
  default: (await import('node:fs')).readFileSync('widget-src/src/styles/doctor-visit.css', 'utf8'),
}));

async function print(file = full()) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  await store.bloodTablesUnified;
  const screen = store.recordScreen(new Date(now), { weight: 'conventional' });

  render(<DoctorVisitReport disclaimer="Disclaimer" read={() => ({ file, screen })}>
    <div className="privacy-notice-link"><a href="/privacy">Privacy</a></div>
  </DoctorVisitReport>);
  const { html } = await getReportHtml();
  const doc = new DOMParser().parseFromString(html!, 'text/html');
  const body = doc.body;
  return { body, screen, html, text: body.textContent!, rows: [...body.querySelectorAll<HTMLTableRowElement>('tbody tr:has(td)')] };
}

it('inlines the print stylesheet with repeating headers, page numbers and continuous Guides', async () => {
  const { html } = await print();
  const css = readFileSync('widget-src/src/styles/doctor-visit.css', 'utf8');
  expect(html).toContain(`<style>${css}</style>`);
  expect(css).toMatch(/@page\s*{\s*margin: 15mm 14mm;\s*@bottom-right.*counter\(page\).*counter\(pages\)/);
  expect(css).toMatch(/thead\s*{[^}]*display: table-header-group/);
  expect(css).not.toMatch(/new-page|break-before: page/);
  expect(css).toMatch(/\.education .*border-top: 2pt solid/);
  expect(css).toContain('.label { font-weight: 600; }');
  expect(css).toMatch(/\.answer, .*\.entries > p, .*break-inside: avoid/);
  expect(css).toMatch(/h4:has.*break-before: avoid/);
  expect(css).toMatch(/h4 \+ ul.*break-inside: avoid/);
  expect(css).toMatch(/thead th\s*{[^}]*white-space: nowrap/);
  expect(css).toContain(':is(.disclaimer,.privacy-notice-link) { font-size: 9pt; }');
});

it('draws the model in order with one header per table and plain results', async () => {
  const { body, screen, text, rows } = await print();
  expect(text).not.toMatch(/ⓘ|Birth month 1|Next Steps|Foundation|Requires Attention/);
  expect(body.querySelectorAll('table')).toHaveLength(2);
  expect(body.querySelectorAll('thead')).toHaveLength(2);
  expect(body.querySelector('td strong, td b, td div, svg')).toBeNull();
  expect(body.querySelector('.new-page, footer')).toBeNull();
  expect(body.querySelector('header .disclaimer + .privacy-notice-link a')?.getAttribute('href')).toBe('/privacy');
  const groups = body.querySelectorAll('table:first-of-type tbody');
  expect(groups[0].textContent).toContain('Weight');
  expect(groups[groups.length - 1].querySelector('[scope=rowgroup]')).toBeNull();
  expect(groups[groups.length - 1].textContent).toContain('BMI');
  expect(rows.some(row => row.cells[1].textContent?.includes('Ref'))).toBe(true);
  const order = ['Jan 1970', '180 cm', 'Disclaimer', 'Taking', 'Atorvastatin 10 mg',
    L.provider, name, typed, '33 mg', 'lb', 'Waist-to-height', 'BMI', 'Daily protein', 'Non-HDL', 'Calculated',
    'Blood tests', 'Sep 2026', libraryLabels.guides, QUESTION_CARDS[0].label];
  let last = -1;
  for (const word of order) {
    last = text.indexOf(word, last + 1);
    expect(last, word).toBeGreaterThanOrEqual(0);
  }
  if (!('sections' in screen.plan)) throw Error('No plan');
  for (const card of screen.plan.sections.flatMap(s => s.cards).flatMap(c => c.suggestions)) {
    for (const word of [card.title, card.description, card.reason, ...card.guidelines ?? [], ...card.references?.map(r => r.label) ?? []])
      if (word) expect(text.includes(word)).toBe(true);
  }
  for (const view of screen.plan.screeningViews) for (const p of view.paragraphs) expect(text.includes(p)).toBe(true);
});

it('preserves an open result without a routine date and prints the supplied routine date after a normal result', async () => {
  const file = full();
  const open = await print(file);
  expect(/Abnormal|Positive/.test(open.text)).toBe(true);
  expect(open.text.includes('Sep 2027')).toBe(false);
  cleanup();
  file.screenings.colorectalResult = 'normal';
  const closed = await print(file);
  expect(closed.text.includes('Sep 2027')).toBe(true);
});

it('omits empty tables and sections, retaining only the questions supplied without a plan', async () => {
  const { body, text } = await print(empty());
  expect(body.querySelector('table, section:empty, section > h3, .new-page')).toBeNull();
  expect(text.includes(L.provider)).toBe(false);
  expect(text.includes('Supplements')).toBe(false);
});

it('prints the four complete catalogue entries in order including every source label and link', async () => {
  const { body } = await print();
  const articles = [...body.querySelectorAll('.education > article')];
  expect(articles).toHaveLength(4);
  QUESTION_CARDS.forEach((q, i) => {
    const expected = [q.label, q.lead, q.intro, ...q.sections.flatMap(s => [s.heading, ...s.blocks.flatMap(b =>
      'items' in b ? [...b.items] : 'paragraphs' in b ? [b.label, ...b.paragraphs] : [b.text])]),
      libraryLabels.sources, ...q.sources.map(s => s.label)].join('');
    expect(articles[i].textContent === expected).toBe(true);
    expect([...articles[i].querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(q.sources.map(s => s.url));
  });
});

it('prints the minor notice once before the first section and keeps the protein question', async () => {
  const file = full();
  file.profile.birthYear = 2015;
  const { body, screen, html } = await print(file);
  if (!('screeningViews' in screen.plan)) throw Error('No plan');
  const notice = screen.plan.sections[0].cards[0].suggestions[0];
  const block = body.querySelector('header + article');
  expect(block?.textContent).toContain(notice.description);
  expect(body.textContent?.split(notice.title)).toHaveLength(2);
  expect(block?.nextElementSibling).toBe(body.querySelector('section'));
  expect(screen.plan.screeningViews.length).toBeGreaterThanOrEqual(2);
  for (const view of screen.plan.screeningViews) for (const p of view.paragraphs) {
    expect(body.textContent?.includes(p)).toBe(false);
    expect(html?.includes(p)).toBe(false);
  }
  expect([...body.querySelectorAll('.education > article > h3')].map(h => h.textContent)).toEqual([QUESTION_CARDS[1].label]);
});

it('wraps many labs, mixed units and long names with no active markup or private fields', async () => {
  const file = full(120);
  file.labValues.push({ ...file.labValues.at(-1)!, id: 'mixed', recordedAt: '2026-12-01', unit: 'µg/L' });
  file.documents.push({ id: 'doc', title: 'PRIVATE-DOC', type: 'pathology_report', date: null, fileRef: 'PRIVATE-ORIGINAL',
    contentHash: '', mimeType: '', extractedText: 'PRIVATE-TEXT', addedAt: now });
  Object.assign(file, { chat: 'PRIVATE-CHAT', email: 'private@example.org', credentials: 'PRIVATE-KEY' });
  const network = vi.spyOn(globalThis, 'fetch');
  const { body, rows, text, html } = await print(file);
  expect(network).not.toHaveBeenCalled();
  network.mockRestore();
  expect(rows.map(r => r.cells[0].textContent).filter(t => t?.startsWith('Test Sample')))
    .toEqual(Array.from({ length: 120 }, (_, i) => 'Test Sample ' + i));
  expect(rows.find(r => r.cells[0].textContent === 'Test Sample 119')?.cells[3].textContent).toBe('< 10 µg/L');
  expect(rows.length).toBeGreaterThan(120);
  for (const word of ['µg/L', 'mg/L', name, typed, 'Ref', '<']) expect(text.includes(word), word).toBe(true);
  expect(body.querySelector('img,script,button,input,select,textarea,summary,details,canvas,figure,.us-product,[class*=grade]')).toBeNull();
  expect(/PRIVATE-|private@|fictional subject|MicroVitamin|Shop now|amzn\.to|beautyofjoseon/.test(html!)).toBe(false);
});

it('prints the lab eGFR once with its source and leaves stopped supplements out', async () => {
  const file = full();
  file.supplements[0].status = 'stopped';
  file.labValues.push({ id: 'kidney', metricName: 'egfr', unit: 'mL/min/1.73m²', value: 80,
    recordedAt: '2026-12-12', createdAt: now, referenceLow: null, referenceHigh: null,
    source: 'lab_import', status: 'active', correctsId: null });
  const { rows, text } = await print(file);
  const labels = rows.map(row => row.cells[0].textContent);
  expect(labels.filter(label => label?.includes('eGFR'))).toEqual(['eGFR · Lab result']);
  expect(text.includes(typed)).toBe(false);
});

it('omits unused columns throughout a table', async () => {
  const file = empty();
  file.labValues = full().labValues.filter(row => row.id === 'l0');
  const { body, rows } = await print(file);
  expect(body.querySelectorAll('col')).toHaveLength(3);
  expect(body.querySelectorAll('thead th')).toHaveLength(3);
  expect(body.querySelector('tbody th[scope=rowgroup]')).toBeNull();
  expect(rows[0].querySelectorAll('td')).toHaveLength(2);
});

it('styles line labels and nests general topics under Guides', async () => {
  const { body } = await print();
  const labels = [...body.querySelectorAll('span.label')].map(s => s.textContent);
  expect(body.querySelector('span.label')?.parentElement?.textContent).toBe('Statin · Taking · Atorvastatin 10 mg');
  for (const label of body.querySelectorAll('span.label')) expect(label.nextSibling?.textContent).toMatch(/^ · /);
  expect(labels).toEqual(expect.arrayContaining(['Statin', 'Screening method', 'Result']));
  expect(body.querySelectorAll('.education > section > h2')).toHaveLength(0);
  expect(body.querySelector('.education > section > h3')).toBeTruthy();
});

it.each([1970, 2015])('prints one Screening h2 and a test h3 for birth year %i', async birthYear => {
  const file = full();
  file.profile.birthYear = birthYear;
  const { body } = await print(file);
  const headings = [...body.querySelectorAll('h2')].filter(h => h.textContent === 'Screening');
  expect(headings).toHaveLength(1);
  const section = headings[0].parentElement!;
  expect(section.querySelector('.answer > h3')?.textContent).toMatch(/colorectal/i);
  expect(section.textContent).not.toContain('Cancer Screening');
});

it('draws a rising result as a rising line', async () => {
  const file = full();
  file.measurements.push({ ...file.measurements.find(m => m.id === 'weight10')!, id: 'weight09', value: 70, recordedAt: '2026-12-09' });
  const { body } = await print(file);
  const line = [...body.querySelectorAll('tr')].find(r => r.cells[0].textContent === 'Weight')!.querySelector('polyline')!;
  const heights = line.getAttribute('points')!.split(' ').map(p => Number(p.split(',')[1]));
  expect(heights[0]).toBeGreaterThan(heights[2]); // y runs down the page
});
