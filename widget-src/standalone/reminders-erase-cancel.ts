/**
 * The erase's reminders teardown as one state (US-11 AC4c, AC15), kept apart
 * from reminders.ts, whose cancelRemindersForErase drives it.
 *
 * What the erase saw is not decided here: the record session keeps the erase's
 * observed set, every opt-in row seen in any copy or merge from the erase's
 * start through its final save (I1), and hands it to the commit. This state says only
 * whether the prepare ran and holds the Drive proof it fetched, in memory, for
 * the erase's span: it lives in the one erase's closure (cancelRemindersForErase),
 * so a refused erase, whose commit never runs, drops it with the closure. The commit decides what to cancel from the freshest rows,
 * synchronously, just before its requests leave (I3, health-core's `toCancel`).
 */

/** `ready`: the prepare ran, with the Drive proof when one could be had.
 *  `unprepared`: the prepare threw, nothing kept. `done`: committed, or never begun. */
export type EraseCancel =
  | { kind: 'unprepared' }
  | { kind: 'ready'; proof: string | null }
  | { kind: 'done' };
export type EraseCancelEvent =
  | { type: 'prepared' }
  | { type: 'proved'; proof: string | null }
  | { type: 'failed' }
  | { type: 'committed' };

export function eraseCancelTransition(state: EraseCancel, event: EraseCancelEvent): EraseCancel {
  switch (event.type) {
    case 'prepared':
      return { kind: 'ready', proof: null };
    case 'proved':
      return state.kind === 'ready' ? { kind: 'ready', proof: event.proof } : state;
    case 'failed':
      return state.kind === 'ready' ? { kind: 'unprepared' } : state;
    case 'committed':
      return { kind: 'done' };
  }
}
