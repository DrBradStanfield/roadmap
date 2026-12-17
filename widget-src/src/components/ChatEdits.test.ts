// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { RECORD_CHANGED_SINCE_ASKED } from '@roadmap/health-core/erase';
import { transition } from './ChatEdits';

type State = Parameters<typeof transition>[0];
type Event = Parameters<typeof transition>[1];

const lines = { medications: null, review: null };
const empty = { kind: 'edits', ...lines, medUndo: null, profileProposal: null } as const;
const profile = { kind: 'profile', sex: 'female', heightCm: null } as const;
const undo = {
  before: [{ medicationKey: 'statin', drugName: 'simvastatin', doseValue: 10, doseUnit: 'mg' }],
  written: [{ medicationKey: 'statin', drugName: 'simvastatin', doseValue: 20, doseUnit: 'mg' }],
};
const both = { ...empty, medUndo: undo, profileProposal: profile };
const erasing = { kind: 'erasing', at: 'old' } as const;
const changed = { kind: 'recordChanged', at: 'new' } as const;
const refusedParts = { medications: 'Medication refused', review: 'Review refused' };
const reply = { type: 'reply', lines, undo: null, profile: undefined } as const;

const cases: [string, State, Event, State][] = [
  ['offer both actions', empty, { ...reply, undo, profile }, both],
  ['erase in progress', both, { type: 'refused', notice: erasing }, erasing],
  ['record changed', both, { type: 'refused', notice: changed }, changed],
  ['erase stops short', erasing, { type: 'clearNotice' }, empty],
  ['show the reported erase', changed, { type: 'eraseShown', at: 'new' }, changed],
  ['show a later erase', changed, { type: 'eraseShown', at: 'later' }, empty],
  ['clear old actions', both, { type: 'eraseShown', at: 'new' }, empty],
  ['new reply after refusal', changed, { ...reply, profile }, { ...empty, profileProposal: profile }],
  ['field edit keeps actions', both, reply, both],
  ['profile already saved', both, { ...reply, profile: null }, { ...both, profileProposal: null }],
  ['dismiss Undo', both, { type: 'dismiss', part: 'medUndo' }, { ...both, medUndo: null }],
  ['dismiss proposal', both, { type: 'dismiss', part: 'profileProposal' }, { ...both, profileProposal: null }],
  ['refuse parts', both, { ...reply, lines: refusedParts }, { ...both, ...refusedParts, medUndo: null }],
  ['dismiss one part', { ...empty, ...refusedParts }, { type: 'dismiss', part: 'review' }, { ...empty, medications: refusedParts.medications }],
  ['next question', { ...both, review: 'Review refused' }, { type: 'clearNotice' }, both],
  // US-67 AC8: an Undo refused because a row changed since goes, and its line says why; the proposal stays.
  ['undo refused', both, { type: 'undoRefused' }, { ...both, medUndo: null, medications: RECORD_CHANGED_SINCE_ASKED }],
  ['undo refused after a refusal', changed, { type: 'undoRefused' }, changed],
];

it.each(cases)('US-16 AC2e and US-67 AC2: %s', (_, state, event, expected) => {
  expect(transition(state, event)).toEqual(expected);
});
