// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { moveBloodMeasurements } from '@roadmap/health-core/blood-tests';
import { createMeasurement } from '@roadmap/health-core/roadmap-file';
import { read, sample, empty, now } from '@roadmap/health-core/medication-provider.fixtures';
import { QUESTION_CARDS } from '@roadmap/health-core/library/question-cards';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { reportLabels as L } from '@roadmap/health-core/report-labels';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { RoadmapStore } from '../storage/roadmap-store';
import { getReportHtml } from '../lib/report-html';
import { DoctorVisitReport } from './DoctorVisitReport';

afterEach(cleanup);
const name = 'Medicine' + 'x'.repeat(220);
const typed = '<img src=x onerror=alert(1)> & "test"';
function full(count = 1) {
  const file = read(sample(name, {}, 'MedicationRequest', '4.0.1', 'PRIVATE-PROVIDER'));
  Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1 });
  for (const metricType of ['weight', 'waist', 'ldl', 'total_cholesterol', 'hdl', 'creatinine']) {
    const value = { ldl: 3, total_cholesterol: 5, hdl: 1 }[metricType] ?? 80;
    for (const day of [10, 11]) file.measurements.push(createMeasurement({
      id: metricType + day, metricType, value: value + day - 10, recordedAt: '2026-12-' + day, createdAt: now,
    }));
  }
  Object.assign(file, moveBloodMeasurements(file.measurements, file.labValues));
  for (let i = 0; i < count; i++) file.labValues.push({
    id: 'l' + i, metricName: 'Test sample ' + i, unit: i % 2 ? 'mg/L' : 'µg/L', value: 10,
    recordedAt: '2026-12-11', createdAt: now, referenceLow: 5, referenceHigh: 20,
    source: 'lab_import', status: 'active', correctsId: null, comparator: '<',
  });
  file.medications.push({ id: 'm', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg', updatedAt: now });
  file.supplements.push({ id: 's', supplementKey: 'custom', supplementName: typed, doseValue: 33, doseUnit: 'mg',
    startedAt: now, updatedAt: now, status: 'active' });
  Object.assign(file.screenings, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-09', colorectalResult: 'abnormal' });
  return file;
}

async function print(file = full()) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  await store.bloodTablesUnified;
  const screen = store.recordScreen(new Date(now), { weight: 'conventional' });

  render(<DoctorVisitReport read={() => ({ file, screen })}>Footer</DoctorVisitReport>);
  const { html } = await getReportHtml();
  const doc = new DOMParser().parseFromString(html!, 'text/html');
  const body = doc.body;
  return { body, screen, html, text: body.textContent!, rows: [...body.querySelectorAll<HTMLTableRowElement>('tbody tr')] };
}

it('prints each reading once in screen units, then measures, medicines, supplements, screening and education', async () => {
  const { body, screen, text, rows } = await print();
  for (const r of [...screen.myData.vitals, ...screen.myData.bloodTests, ...screen.myData.labTests]) {
    if (!r.latest) continue;
    const found = rows.filter(row => row.cells[0].textContent === r.label);
    expect(found).toHaveLength(1);
    expect(found[0].cells[1].textContent).toBe([r.latest.value, ' ', r.unit, r.target].join(''));
    expect(found[0].cells[2].textContent).toBe(r.latest.day);
    expect(found[0].cells[3].textContent).toBe(r.previous ?? '');
    expect(!!found[0].querySelector('polyline')).toBe(r.trend.length > 1);
  }
  expect(body.querySelector('thead')).toBeTruthy();
  expect(body.querySelector('svg')).toBeTruthy();
  expect(body.querySelector('footer')?.textContent).toBe('Footer');
  const order = ['180 cm', 'lb', 'Waist-to-height', 'BMI', 'Daily protein', 'Non-HDL', 'calculated', 'Taking', 'Atorvastatin 10 mg',
    L.provider, name, typed, '33 mg', '2026-09', QUESTION_CARDS[0].label, 'Footer'];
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
  expect(body.querySelector('table, section:empty, h3')).toBeNull();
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
    expect(articles[i].textContent?.replace(/ⓘ /g, '') === expected).toBe(true);
    expect([...articles[i].querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(q.sources.map(s => s.url));
  });
});

it('follows minor question placement', async () => {
  const file = full();
  file.profile.birthYear = 2015;
  const { body } = await print(file);
  expect([...body.querySelectorAll('.education > article > h2')].map(h => h.textContent)).toEqual([QUESTION_CARDS[1].label]);
});

it('wraps many labs, mixed units and long names with no active markup or private fields', async () => {
  const file = full(120);
  file.documents.push({ id: 'doc', title: 'PRIVATE-DOC', type: 'pathology_report', date: null, fileRef: 'PRIVATE-ORIGINAL',
    contentHash: '', mimeType: '', extractedText: 'PRIVATE-TEXT', addedAt: now });
  Object.assign(file, { chat: 'PRIVATE-CHAT', email: 'private@example.org', credentials: 'PRIVATE-KEY' });
  const network = vi.spyOn(globalThis, 'fetch');
  const { body, rows, text, html } = await print(file);
  expect(network).not.toHaveBeenCalled();
  network.mockRestore();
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
  expect(labels.filter(label => label?.includes('eGFR'))).toEqual(['eGFR · lab']);
  expect(text.includes(typed)).toBe(false);
});
