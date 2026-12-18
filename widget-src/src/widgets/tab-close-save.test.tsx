// @vitest-environment jsdom
/**
 * US-74 AC4a and US-75 AC5a: an entry typed into the waist or blood pressure widget is saved when the tab
 * closes, as the full app saves a typed weight, waist or blood pressure (US-06 AC15, AC15a; Brad 2026-11-03).
 * A closing tab fires no blur, so the widget stages the entry on the one page-hide path (lib/page-hide.ts),
 * before that path's one synchronous write. The device copy is read straight after the event, with no await,
 * so only that write can have put it there; then again once the saves' own writes finish. Synthetic values only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { localDay } from '@roadmap/health-core/merge';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { RoadmapStore } from '../storage/roadmap-store';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import * as data from '../lib/roadmap-data';
import { ensureIsoDatetime } from '../lib/recordedAt';
import { afterPageHide } from '../lib/page-hide';
import { WaistToHeightWidget } from './WaistToHeight';
import { BloodPressureWidget } from './BloodPressure';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
/** The device copy as it is now: no await, so only a synchronous write shows. */
let file = (): RoadmapFile => new LocalStorageAdapter().readSync(ROADMAP_FILE_NAME).body as RoadmapFile;
const rows = (metric: string) => file().measurements.filter((m) => m.metricType === metric);
const active = (metric: string) => rows(metric).filter((m) => m.status === 'active').map((m) => m.value);
const height = () => file().profile?.heightCm ?? null;
const pressure = () => [active('systolic_bp'), active('diastolic_bp')];
const box = (label: RegExp, n = 0) => screen.getAllByLabelText(label, { selector: 'input' })[n] as HTMLInputElement;
/** Typed as the audit's witness types: an input event on the box (Reading 2's boxes are the second match). */
const type = (label: RegExp, value: string, n = 0) => fireEvent.input(box(label, n), { target: { value } });
type Departure = 'pagehide' | 'beforeunload' | 'hidden';
/** The tab goes: the browser fires the event and nothing else (no blur, no timer, no await). */
const depart = (event: Departure) => act(() => {
  if (event !== 'hidden') { window.dispatchEvent(new Event(event)); return; }
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  delete (document as unknown as { visibilityState?: string }).visibilityState;
});
/** An earlier save still on its way: the next write waits until the returned call answers it. */
const held = () => { let answer = () => {}; const real = data.flushRoadmapStore;
  vi.spyOn(data, 'flushRoadmapStore').mockImplementationOnce(() => new Promise<void>((r) => { answer = r; }).then(() => real())); return () => answer(); };
const settled = () => act(async () => { await data.flushRoadmapStore(); await new Promise((r) => setTimeout(r, 0)); });

let release: () => void;
beforeEach(async () => {
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockReturnValue(() => {});
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no HTTP')));
  localStorage.clear(); localStorage.setItem('health_roadmap_unit_system', 'si');
  await data.initRoadmapStore(new LocalStorageAdapter());
  await data.saveChangedMeasurements({ heightCm: 178 }, {}, data.getShownErase()); await data.flushRoadmapStore();
  release = afterPageHide(() => {}); // the widgets bundle's own place on the path (standalone/widgets.tsx)
});
afterEach(async () => { release(); cleanup(); vi.restoreAllMocks(); await data.flushRoadmapStore(); vi.unstubAllGlobals(); });
type Row = [title: string, typed: Array<[RegExp, string, number?]>, events: Departure[], read: () => unknown, expected: unknown];
const typeThenDepart = (Widget: typeof WaistToHeightWidget) => async (_title: string, typed: Row[1], events: Row[2], read: Row[3], expected: Row[4]) => {
  render(<Widget />); for (const [label, value, n] of typed) type(label, value, n);
  for (const event of events) depart(event);
  expect(read()).toEqual(expected);
  await act(() => data.flushRoadmapStore());
  expect(read()).toEqual(expected); // and once the saves' own writes have finished
};
const waistRows: Row[] = [
  ['waist typed, tab closed (pagehide) without leaving the box: the waist is on the device', [[/^Waist/, '90']], ['pagehide'], () => active('waist'), [90]],
  ['waist typed, tab closed (beforeunload): the waist is on the device', [[/^Waist/, '90']], ['beforeunload'], () => active('waist'), [90]],
  ['weight typed, tab closed: the weight is on the device', [[/^Weight/, '82']], ['pagehide'], () => active('weight'), [82]],
  ['height typed, tab closed inside its 500 ms timer: the height is on the device', [[/^Height/, '180']], ['pagehide'], height, 180],
  ['height and waist typed, tab closed: both are on the device in the one write', [[/^Height/, '181'], [/^Waist/, '91']], ['pagehide'], () => [height(), active('waist')], [181, [91]]],
  ['height typed, tab hidden (not closed) inside its timer: the waiting height is on the device, as About you\'s', [[/^Height/, '182']], ['hidden'], height, 182],
  ['waist typed, tab hidden: not saved, as the full app\'s weight box', [[/^Waist/, '92']], ['hidden'], () => active('waist'), []],
  ['waist typed, tab hidden, then closed: the waist is on the device', [[/^Waist/, '92']], ['hidden', 'pagehide'], () => active('waist'), [92]],
  ['height and waist typed, tab hidden: the waiting height is on the device, the waist is not', [[/^Height/, '183'], [/^Waist/, '97']], ['hidden'], () => [height(), active('waist')], [183, []]],
  ['beforeunload then pagehide: one waist row', [[/^Waist/, '93']], ['beforeunload', 'pagehide'], () => rows('waist').map((m) => [m.value, m.status]), [[93, 'active']]],
  ['control: a height out of range ("17", half typed), tab closed: the record\'s height stays', [[/^Height/, '17']], ['pagehide'], height, 178],
  ['control: a waist out of range, tab closed: nothing written', [[/^Waist/, '9']], ['pagehide'], () => rows('waist'), []],
];
const bpRows: Row[] = [
  ['a reading typed, tab closed (pagehide) without leaving the boxes: the pair is on the device', [[/^Systolic/, '128'], [/^Diastolic/, '82']], ['pagehide'], pressure, [[128], [82]]],
  ['a reading typed, tab closed (beforeunload): the pair is on the device', [[/^Systolic/, '128'], [/^Diastolic/, '82']], ['beforeunload'], pressure, [[128], [82]]],
  ['two readings typed, tab closed: their average is the pair saved', [[/^Systolic/, '130'], [/^Diastolic/, '84'], [/^Systolic/, '126', 1], [/^Diastolic/, '80', 1]], ['pagehide'], pressure, [[128], [82]]],
  ['a reading typed, tab hidden: not saved, as the full app\'s weight box', [[/^Systolic/, '124'], [/^Diastolic/, '78']], ['hidden'], pressure, [[], []]],
  ['a reading typed, tab hidden, then closed: the pair is on the device', [[/^Systolic/, '124'], [/^Diastolic/, '78']], ['hidden', 'pagehide'], pressure, [[124], [78]]],
  ['beforeunload then pagehide: one pair, dated today', [[/^Systolic/, '122'], [/^Diastolic/, '79']], ['beforeunload', 'pagehide'],
    () => [rows('systolic_bp'), rows('diastolic_bp')].map((r) => r.map((m) => [m.value, m.status, m.recordedAt.slice(0, 10)])), [[[122, 'active', localDay(new Date())]], [[79, 'active', localDay(new Date())]]]],
  ['control: only the top number typed, tab closed: nothing written', [[/^Systolic/, '128']], ['pagehide'], () => [rows('systolic_bp'), rows('diastolic_bp')], [[], []]],
  ['control: a reading upside down (an error), tab closed: nothing written', [[/^Systolic/, '80'], [/^Diastolic/, '120']], ['pagehide'], () => rows('systolic_bp'), []],
];

describe('US-74 AC4a: the waist widget saves a typed entry when the tab closes', () => {
  it.each(waistRows)('%s', typeThenDepart(WaistToHeightWidget));

  it('control: nothing typed (the boxes show the record), tab closed: no row is added or re-dated', async () => {
    await data.addMeasurement('waist', 88, ensureIsoDatetime('2026-01-10'), data.getShownErase()); await data.flushRoadmapStore();
    const before = rows('waist');
    render(<WaistToHeightWidget />); depart('pagehide');
    expect([rows('waist'), height()]).toEqual([before, 178]);
  });

  it('a waist already saved today, then changed and the tab closed: today\'s row is corrected, one active row', async () => {
    render(<WaistToHeightWidget />);
    type(/^Waist/, '94'); fireEvent.focusIn(document.body); // left: saved as usual
    await act(() => data.flushRoadmapStore());
    expect(active('waist')).toEqual([94]);
    type(/^Waist/, '95'); depart('pagehide');
    expect(active('waist')).toEqual([95]);
  });

  it.each([['pagehide', 'that write answered, then the boxes left'], ['pagehide', 'the boxes left, then that write answered'], ['hidden', 'that write answered, then the boxes left'], ['pagehide', 'the next-step link clicked, then that write answered'], ['hidden', 'the next-step link clicked, then that write answered']] as const)('a save still on its way (height and waist left, the write not answered), then weight typed, waist and height changed, tab %s: the device holds that save and, on a close, the weight; the page stays, %s: the newer entries are saved, and the link follows only once they are', async (event, then) => {
    const answer = held(), answerFirst = then.startsWith('that'), atLink: unknown[] = [];
    render(<WaistToHeightWidget nextUrl="/next" nextLabel="Next step" navigate={() => { atLink.push([height(), active('waist'), active('weight')]); }} />);
    type(/^Height/, '180'); type(/^Waist/, '94');
    fireEvent.focusIn(document.body); // left: the save stages both, then waits on the write
    await act(async () => { await Promise.resolve(); });
    type(/^Weight/, '82'); type(/^Waist/, '95'); type(/^Height/, '181');
    expect([height(), active('waist'), active('weight')]).toEqual([178, [], []]); // nothing on the device yet
    depart(event);
    expect([height(), active('waist'), active('weight')]).toEqual([180, [94], event === 'hidden' ? [] : [82]]);
    // The page stays (back-forward cache, iOS leaving the app): what the hide could not save is saved once that write is answered.
    if (answerFirst) { answer(); await settled(); expect([height(), active('waist')]).toEqual([181, event === 'hidden' ? [94] : [95]]); }
    if (then.includes('link')) fireEvent.click(screen.getByText('Next step')); else fireEvent.focusIn(document.body); if (!answerFirst) { await settled(); answer(); }
    await settled(); await settled(); // the link's spy reads the device copy when it is called
    expect([box(/^Waist/).value, height(), active('waist'), active('weight'), atLink]).toEqual(['95', 181, [95], [82], then.includes('link') ? [[181, [95], [82]]] : []]);
  });
});

describe('US-75 AC5a: the blood pressure widget saves typed readings when the tab closes', () => {
  it.each(bpRows)('%s', typeThenDepart(BloodPressureWidget));

  it('control: nothing typed (Reading 1 shows the record\'s pair), tab closed: no row is added or re-dated', async () => {
    const at = ensureIsoDatetime('2026-01-10');
    await data.bulkSaveMeasurements([{ metricType: 'systolic_bp', value: 118, recordedAt: at, source: 'manual' }, { metricType: 'diastolic_bp', value: 76, recordedAt: at, source: 'manual' }], data.getShownErase()); await data.flushRoadmapStore();
    const before = rows('systolic_bp');
    render(<BloodPressureWidget />);
    expect(box(/^Systolic/).value).toBe('118');
    depart('pagehide');
    expect(rows('systolic_bp')).toEqual(before);
  });

  it('a pair already saved today, then changed and the tab closed: today\'s pair is corrected, one active pair', async () => {
    render(<BloodPressureWidget />);
    type(/^Systolic/, '132'); type(/^Diastolic/, '86'); fireEvent.keyDown(box(/^Diastolic/), { key: 'Enter' });
    await act(() => data.flushRoadmapStore());
    type(/^Systolic/, '134'); type(/^Diastolic/, '88'); depart('pagehide');
    expect(pressure()).toEqual([[134], [88]]);
  });

  it.each([['Enter', true], ['Enter', false], ['the next-step link', true], ['the next-step link', false]] as const)('a save still on its way (Enter, its write not answered), the reading changed, tab closed: the first pair stays; the page stays, then %s (that write answered first: %s): the newer pair is saved', async (how, answerFirst) => {
    const answer = held(), navigate = vi.fn();
    render(<BloodPressureWidget nextUrl="/next" nextLabel="Next step" navigate={navigate} />);
    type(/^Systolic/, '128'); type(/^Diastolic/, '82');
    fireEvent.keyDown(box(/^Diastolic/), { key: 'Enter' }); // the save stages the pair, then waits on the write
    await act(async () => { await Promise.resolve(); });
    type(/^Systolic/, '134'); type(/^Diastolic/, '88');
    expect(active('systolic_bp')).toEqual([]); // nothing on the device yet
    depart('pagehide');
    expect([rows('systolic_bp'), rows('diastolic_bp')].map((r) => r.map((m) => [m.value, m.status]))).toEqual([[[128, 'active']], [[82, 'active']]]);
    if (answerFirst) { answer(); await settled(); } // the page stays (back-forward cache, iOS leaving the app)
    if (how === 'Enter') fireEvent.keyDown(box(/^Diastolic/), { key: 'Enter' }); else fireEvent.click(screen.getByText('Next step'));
    if (!answerFirst) { await settled(); answer(); } await settled(); await settled();
    expect([pressure(), navigate.mock.calls.length]).toEqual([[[134], [88]], how === 'Enter' ? 0 : 1]);
  });
});

it.each([['waist', WaistToHeightWidget, /^Waist/, 'waist'], ['blood pressure', BloodPressureWidget, /^Systolic/, 'systolic_bp']] as const)(
  'control: the %s widget gone from the page, then the tab closed: it stages nothing', (_name, Widget, label, metric) => {
    const view = render(<Widget />); type(label, '128'); if (metric === 'systolic_bp') type(/^Diastolic/, '82');
    view.unmount(); depart('pagehide');
    expect(rows(metric)).toEqual([]);
  });

// The audit's reproduction rows, verbatim: a memory cloud record, the write awaited after the close.
describe('the audit reproduction rows, on a cloud record', () => {
  let cloud: MemoryCloud;
  beforeEach(async () => {
    localStorage.setItem('health_roadmap_backend', 'memory'); cloud = new MemoryCloud();
    file = () => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json);
    await data.initRoadmapStore(new MemoryAdapter(cloud));
    await data.saveChangedMeasurements({ heightCm: 178 }, {}, data.getShownErase()); await data.flushRoadmapStore();
  });
  afterEach(() => { file = () => new LocalStorageAdapter().readSync(ROADMAP_FILE_NAME).body as RoadmapFile; });

  it.each([
    ['control: waist typed, box left, tab closed: saved', WaistToHeightWidget, [[/^Waist/, '90']], true, () => active('waist'), [90]],
    ['waist typed, tab closed without leaving the box: the waist is saved', WaistToHeightWidget, [[/^Waist/, '90']], false, () => active('waist'), [90]],
    ['height typed, tab closed inside its 500 ms timer: the height is saved', WaistToHeightWidget, [[/^Height/, '180']], false, height, 180],
    ['blood pressure typed, tab closed without leaving the boxes: the pair is saved', BloodPressureWidget, [[/^Systolic/, '128'], [/^Diastolic/, '82']], false, pressure, [[128], [82]]],
  ] as const)('%s', async (_title, Widget, typed, leaveFirst, read, expected) => {
    render(<Widget />); for (const [label, value] of typed) type(label, value);
    if (leaveFirst) { fireEvent.pointerDown(document.body); fireEvent.focusIn(document.body); }
    window.dispatchEvent(new Event('pagehide'));
    await act(() => data.flushRoadmapStore());
    expect(read()).toEqual(expected);
  });
});
