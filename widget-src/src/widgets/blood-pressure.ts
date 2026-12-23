import { bpTier, type BpTier } from '@roadmap/health-core/bp-tier';
import { isActive } from '@roadmap/health-core/blood-tests';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { currentPressure } from '@roadmap/health-core/day-readings';
import { localDay } from '@roadmap/health-core/merge';
import { PlanError, computePlan } from '@roadmap/health-core/plan';
import { slotKey } from '@roadmap/health-core/record-edit-rules';
import { slotIndex, bulkAppendValues } from '@roadmap/health-core/record-edits-bulk';
import type { FileMeasurement } from '@roadmap/health-core/roadmap-file';
import type { Suggestion, SuggestionInputs } from '@roadmap/health-core/types';
import { pressureInverted } from '@roadmap/health-core/validation';
import { readTypedValue, validateTypedValue } from '../lib/blood-test-cell';
import { ensureIsoDatetime } from '../lib/recordedAt';
import {
  bulkSaveMeasurements, currentSaveStatus, flushRoadmapStore, getBackendKind, isKnownMinorNow, readableRecordSync, recordFileSync,
} from '../lib/roadmap-data';
import { healthWritesAllowed } from '../lib/storage';

export interface Pair { sys: number; dia: number }
export interface Typed { sys: string; dia: string }
export type Reading = { kind: 'blank' } | { kind: 'half' } | { kind: 'error' } | { kind: 'pair'; pair: Pair };
// Null means an empty slot.
export interface Ids { sys: string | null; dia: string | null }

const METRIC = { sys: 'systolic_bp', dia: 'diastolic_bp' } as const;
const HALVES = ['sys', 'dia'] as const;
const TIER_CARD: Partial<Record<BpTier, string>> = { crisis: 'bp-crisis', stage2: 'bp-stage2', stage1: 'bp-stage1' };

// Count each event once per page view across all blood pressure blocks.
export const bpPageView = { mounted: 0, savedCounted: false };

export function readReading(typed: Typed): Reading {
  const half = (h: 'sys' | 'dia'): number | null | undefined => {
    const text = typed[h];
    if (text === '') return undefined;
    return validateTypedValue(METRIC[h], text, 'si').error ? null : readTypedValue(METRIC[h], text, 'si');
  };
  const sys = half('sys'), dia = half('dia');
  if (sys === undefined && dia === undefined) return { kind: 'blank' };
  if (sys === null || dia === null) return { kind: 'error' };
  if (sys === undefined || dia === undefined) return { kind: 'half' };
  return pressureInverted(sys, dia) ? { kind: 'error' } : { kind: 'pair', pair: { sys, dia } };
}

// Whole mmHg, halves up.
export function averageOf(pairs: readonly Pair[]): Pair {
  const mean = (h: keyof Pair) => Math.round(pairs.reduce((sum, p) => sum + p[h], 0) / pairs.length);
  return { sys: mean('sys'), dia: mean('dia') };
}

export function recordPair(): { pair: Pair; day: string; ids: Ids } | null {
  const file = readableRecordSync();
  const reading = file && currentPressure(file.measurements);
  if (!reading) return null;
  const { day, sys, dia } = reading;
  return { pair: { sys: sys.value, dia: dia.value }, day, ids: { sys: sys.id, dia: dia.id } };
}

export interface Result { pair: Pair; tier: BpTier | null; card: Suggestion | null }

// A known minor gets no adult stage or card.
// Any one crisis reading overrides the average for the stage and card.
export function resultFor(pairs: readonly Pair[], now = new Date()): Result {
  const pair = averageOf(pairs);
  if (isKnownMinorNow()) return { pair, tier: null, card: null };
  const crisis = pairs.find((p) => bpTier(p.sys, p.dia) === 'crisis');
  const tier = crisis ? 'crisis' : bpTier(pair.sys, pair.dia);
  const id = TIER_CARD[tier];
  if (!id) return { pair, tier, card: null };
  const cardPair = crisis ?? pair;
  const card = (planSuggestions(cardPair, now) ?? pairSuggestions(cardPair)).find((s) => s.id === id) ?? null;
  return { pair, tier, card };
}

// The typed pair must be the only one, even with a later date saved in another timezone.
function planSuggestions(pair: Pair, now: Date): Suggestion[] | null {
  const file = readableRecordSync();
  if (!file) return null;
  const today = localDay(now), stamp = now.toISOString();
  const measurements: FileMeasurement[] = file.measurements.map((m) =>
    isActive(m) && (m.metricType === METRIC.sys || m.metricType === METRIC.dia) ? { ...m, status: 'entered-in-error' } : m);
  for (const h of HALVES) {
    measurements.push({ id: `typed-${h}`, metricType: METRIC[h], value: pair[h], recordedAt: ensureIsoDatetime(today), createdAt: stamp, source: 'manual', status: 'active', correctsId: null, externalId: null });
  }
  try {
    return computePlan({ ...file, measurements }, now).results.suggestions;
  } catch (error) {
    if (error instanceof PlanError) return null;
    throw error;
  }
}

// Without age, the card names no medicine.
function pairSuggestions(pair: Pair): Suggestion[] {
  return calculateHealthResults({ systolicBp: pair.sys, diastolicBp: pair.dia } as SuggestionInputs).suggestions;
}

// Include unreadable rows when checking what a write would replace.
export function rowsOn(day: string): Ids {
  const file = recordFileSync();
  if (!file) return { sys: null, dia: null };
  const index = slotIndex(file);
  const at = (h: 'sys' | 'dia') => index.get(slotKey('measurement', METRIC[h], day))?.id ?? null;
  return { sys: at('sys'), dia: at('dia') };
}

// Only replace rows shown or written by this page as of edit `asOf`.
// After a drop, a newer edit may replace the rows it rereads.
export interface Shown { day: string; ids: Ids; asOf: number }

// `kept` and `dropped` are the newest edit numbers for each outcome.
// A changed row or newer erase drops that save and every earlier one.
export type Saves = { kind: 'settled' | 'typing'; edits: number; kept: number; dropped: number; shown: Shown };
export type SavesEvent =
  | { type: 'typed' }
  | { type: 'reread'; seq: number; day: string; ids: Ids }
  | { type: 'kept'; seq: number; day: string; ids: Ids }
  | { type: 'failed'; seq: number; day: string; ids: Ids } // not kept, but these rows are this page's own
  | { type: 'dropped'; seq: number };
export const savesFrom = (shown: Shown): Saves => ({ kind: 'settled', edits: 0, kept: 0, dropped: 0, shown });
// After a drop, a newer edit must reread the day's rows before saving.
export const stale = (s: Saves) => s.dropped > s.shown.asOf;
export const expectedOn = (s: Saves, day: string): Ids => (s.shown.day === day ? s.shown.ids : { sys: null, dia: null });

export function transition(s: Saves, e: SavesEvent): Saves {
  if (e.type === 'typed') return { ...s, kind: 'typing', edits: s.edits + 1 };
  // An older answer must never move the rows back.
  const newer = e.type !== 'dropped' && e.seq >= s.shown.asOf;
  if (e.type === 'reread') return stale(s) && newer ? { ...s, shown: { day: e.day, ids: e.ids, asOf: e.seq } } : s;
  if (e.type === 'failed') return newer ? { ...s, shown: { day: e.day, ids: e.ids, asOf: e.seq } } : s;
  const shown = e.type === 'kept' && newer ? { day: e.day, ids: e.ids, asOf: e.seq } : s.shown;
  const counts = { edits: s.edits, kept: e.type === 'kept' ? Math.max(s.kept, e.seq) : s.kept, dropped: e.type === 'dropped' ? Math.max(s.dropped, e.seq) : s.dropped };
  return { ...counts, kind: counts.edits > Math.max(counts.kept, counts.dropped) ? 'typing' : 'settled', shown };
}

// If the store took a write but could not keep it, the next save
// must expect those rows and retry the flush.
export type SaveOutcome = { kind: 'kept'; ids: Ids } | { kind: 'changed' } | { kind: 'failed'; ids?: Ids };

// Replace only the rows `expected` names. Compare exactly, never by display.
// Use the erase the widget mounted under. A newer erase must reject the write.
export async function savePair(pair: Pair, day: string, expected: Ids, erase: string): Promise<SaveOutcome> {
  if (getBackendKind() === 'local' && !healthWritesAllowed()) return { kind: 'failed' };
  const file = recordFileSync();
  if (!file) return { kind: 'failed' };
  const held = rowsOn(day);
  if (HALVES.some((h) => held[h] !== expected[h])) return { kind: 'changed' };
  const index = slotIndex(file);
  const value = (h: 'sys' | 'dia') => index.get(slotKey('measurement', METRIC[h], day))?.value;
  const at = ensureIsoDatetime(day);
  const rows = HALVES.filter((h) => value(h) !== pair[h]).map((h) => ({
    metricType: METRIC[h], value: pair[h], recordedAt: at, source: 'manual' as const, ...(expected[h] ? { correctsId: expected[h]! } : {}),
  }));
  if (rows.length > 0) {
    // Both halves or neither. No await between trying the batch and writing it.
    if (bulkAppendValues(file, rows.map((r) => ({ kind: 'measurement' as const, ...r })), new Date().toISOString()).saved.length !== rows.length) return { kind: 'changed' };
    const written = bulkSaveMeasurements(rows, erase);
    if ((await written).saved.length !== rows.length) return { kind: 'changed' };
  }
  try {
    await flushRoadmapStore();
  } catch {
    // A failed cloud save counts as kept only with a copy on this device.
    if (currentSaveStatus() !== 'not-saved-on-device') return { kind: 'failed', ids: rowsOn(day) };
  }
  return { kind: 'kept', ids: rowsOn(day) };
}
