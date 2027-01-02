/**
 * US-13 AC27: in this mix no upload saves a blood pressure that nobody measured, and a clear one is saved. Whole readings come
 * first, each with an id that only this test knows. Then they are spread over files, columns and the model's two
 * lists, in either direction, with repeats, misread and unreadable numbers, edits, clears, Replace and a saved day.
 * The check reads the readings and the choices alone. The mix is kind: one reading stays in one list, no number is
 * left out, and the bottoms follow the order of the tops. Without that, wrong pairs are possible (the story's limits).
 * Mutations: every blood pressure refused fails `clear`; a top paired with the next bottom of its column fails `wrong`.
 * Synthetic values only.
 */
import { describe, expect, it } from 'vitest';
import { DAY, extracted, holding, opened, pressureOn, saved } from './pressure-one-reading.test-helpers';
import { parseUnifiedResult, toUnifiedResult } from './lab-extraction';
import { NO_CHOICES } from './upload-choices';

const BATCHES = 1200;
const PREVIOUS = '2026-10-01';

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `value` is what the person leaves on the row: null when it is unreadable or cleared. */
interface Half { id: number; top: boolean; printed: number | string; value: number | null; edit: number | null; replace: boolean }
interface Column { day: string; lists: [Half[], Half[]] }

function genBatch(r: () => number) {
  const chance = (p: number) => r() < p;
  let id = 0;
  let nextTop = 100;
  let nextBottom = 50;
  const reading = (only?: 'top' | 'bottom'): Half[] => {
    id++;
    return [true, false].filter((top) => !only || top === (only === 'top')).map((top) => {
      // Every number is printed once in a batch, so a saved number names its reading.
      const good = top ? ++nextTop : ++nextBottom;
      const printed = chance(0.05) ? good + 300 : chance(0.04) ? '??' : good;
      const edit = printed !== '??' && chance(0.08) ? (top ? ++nextTop : ++nextBottom) : null;
      const value = printed === '??' || chance(0.1) ? null : edit ?? Number(printed);
      return { id, top, printed, value, edit, replace: chance(0.4) };
    });
  };
  const column = (day: string): Column => {
    const lone = chance(0.25) ? (chance(0.5) ? 'top' : 'bottom') : undefined;
    const readings = Array.from({ length: lone ? 1 : Math.floor(r() * 4) }, () => reading(lone));
    const second = readings.map(() => chance(0.3));
    const lists = [false, true].map((extra) => {
      const own = readings.filter((_, i) => second[i] === extra);
      const inTurn = own.flatMap((halves) => (halves.length === 2 && chance(0.2) ? [halves[1]!, halves[0]!] : halves));
      const shown = chance(0.2) ? [...own.flatMap((h) => h.filter((x) => x.top)), ...own.flatMap((h) => h.filter((x) => !x.top))] : inTurn;
      return chance(0.1) ? [...shown, ...shown] : shown;
    });
    return { day, lists: lists as [Half[], Half[]] };
  };
  const files = Array.from({ length: 1 + Math.floor(r() * 3) }, () => [column(DAY), ...(chance(0.3) ? [column(PREVIOUS)] : [])]);
  const top = chance(0.35) ? ++nextTop : null;
  const bottom = chance(0.35) ? ++nextBottom : null;
  return { files, held: `${top ?? ''}/${bottom ?? ''}`, platform: chance(0.5) ? 'web' as const : 'phone' as const };
}
type Batch = ReturnType<typeof genBatch>;

function openBatch({ files, held, platform }: Batch) {
  const answers = files.map((columns) => {
    const rows = (extra: 0 | 1) => columns.flatMap(({ day, lists }) => lists[extra].map((half) => {
      const name = half.top ? 'Systolic BP' : 'Diastolic BP';
      return { ...(extra ? { name } : { metric: half.top ? 'systolic_bp' : 'diastolic_bp', confidence: 'high' }), value: half.printed, unit: 'mmHg', printedName: name, ...(day === DAY ? {} : { recordedAt: day }) };
    }));
    return toUnifiedResult(parseUnifiedResult({ classification: 'lab_report', reportDate: DAY, document: null, values: rows(0), additionalValues: rows(1) }), 'full');
  });
  const s = opened(files.map(() => ({})), platform, extracted);
  return { ...s, files: s.files.map((file, i) => {
    const extraction = answers[i]!;
    const choices = { ...NO_CHOICES, ticks: {} as Record<string, boolean>, edits: {} as Record<string, number>, replace: {} as Record<string, string> };
    const halves = files[i]!.flatMap(({ lists }) => lists.flat());
    const choose = (ref: string, value: number, recordedAt: string | undefined) => {
      const half = halves.find((h) => h.printed === value)!;
      if (half.value === null) choices.ticks[ref] = false;
      else if (half.edit !== null) choices.edits[ref] = half.edit;
      const [top, bottom] = held.split('/');
      if (half.replace && half.value !== null && !recordedAt && (half.top ? top : bottom)) choices.replace[ref] = half.top ? 'held-systolic_bp' : 'held-diastolic_bp';
    };
    extraction.values.forEach((v, n) => choose(`v${n}`, v.displayValue, v.recordedAt));
    extraction.additionalValues.forEach((v, n) => choose(`a${n}`, v.value, v.recordedAt));
    return { ...file, status: { s: 'read' as const, extraction, choices } };
  }) };
}

const inRange = ({ top, value }: Half) => value !== null && (top ? value >= 60 && value <= 250 : value >= 40 && value <= 150);

/** One of: a whole reading, two halves alone, a half beside the saved number, or a number under its Replace. */
function measured(columns: Column[], before: string, after: string): boolean {
  const halves = columns.flatMap((column) => column.lists.flat().map((half) => ({ ...half, alone: column.lists.flat().every((other) => other.top === half.top) })));
  const [topBefore, bottomBefore] = before.split('/') as [string, string];
  const [top, bottom] = after.split('/') as [string, string];
  const tops = halves.filter((h) => h.top && String(h.value) === top);
  const bottoms = halves.filter((h) => !h.top && String(h.value) === bottom);
  if (tops.some((t) => bottoms.some((b) => t.id === b.id || (t.alone && b.alone)))) return true;
  const beside = (own: typeof halves, had: string) => own.some((h) => (had ? h.replace : h.alone));
  return (bottom === bottomBefore && beside(tops, topBefore)) || (top === topBefore && beside(bottoms, bottomBefore));
}

/** A day that holds nothing, and a column of one direction, all of it readable, with a good reading the person keeps. */
const isClear = (columns: Column[], before: string) => before === '/' && columns.some(({ lists }) => {
  const all = lists.flat();
  const inPairs = lists.every((list) => list.length % 2 === 0 && list.every((half, i) => half.top === (i % 2 === 0) && half.id === list[i - (i % 2)]!.id));
  return inPairs && all.every((h) => h.printed !== '??') && all.some((t) => t.top && inRange(t) && all.some((b) => !b.top && b.id === t.id && inRange(b)));
});

describe('US-13 AC27: whole readings, each in one list and in order: every saved blood pressure was measured', () => {
  it(`holds for ${BATCHES} random uploads`, async () => {
    const wrong: unknown[] = [];
    const clearLost: unknown[] = [];
    const reached = { changed: 0, clear: 0 };
    for (let seed = 1; seed <= BATCHES; seed++) {
      const batch = genBatch(mulberry32(seed));
      const record = holding(batch.held);
      const file = await saved(openBatch(batch), record);
      expect(file.labValues, `seed ${seed}`).toEqual([]);
      for (const day of [DAY, PREVIOUS]) {
        const columns = batch.files.flat().filter((column) => column.day === day);
        const [before, after] = [pressureOn(record, day), pressureOn(file, day)];
        if (after !== before) {
          reached.changed++;
          if (!measured(columns, before, after)) wrong.push({ seed, day, before, after });
        }
        if (isClear(columns, before)) {
          reached.clear++;
          if (after.startsWith('/') || after.endsWith('/')) clearLost.push({ seed, day, after });
        }
      }
    }
    expect({ wrong, clearLost }).toEqual({ wrong: [], clearLost: [] });
    expect(reached.changed).toBeGreaterThan(BATCHES / 3);
    expect(reached.clear).toBeGreaterThan(BATCHES / 5);
  });
});
