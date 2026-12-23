import type { CellUnit } from '@roadmap/health-core/cell-unit';

// Keep the unit and its label from typing start so the label names the unit committed.
// The unit is null for a lab or a title.
export type Draft = null | { key: string; text: string; unit: CellUnit | null; unitLabel: string | null };

export type DraftEvent =
  /** The row's current unit and label are read only when starting a draft. */
  | { type: 'type'; key: string; text: string; unit: CellUnit | null; unitLabel: string | null }
  /** Blur, Enter or Save. */
  | { type: 'commit' }
  /** A control in this row took focus. */
  | { type: 'focus'; key: string }
  | { type: 'escape' }
  /** Keys of inputs that accept typing now. A missing key drops its draft. */
  | { type: 'rows'; inputs: ReadonlySet<string> };

// When switching inputs, commit send to the engine first or the old draft is lost.
export interface DraftStep { draft: Draft; send: Draft }

export function transition(draft: Draft, e: DraftEvent): DraftStep {
  switch (e.type) {
    case 'type':
      if (draft && draft.key === e.key) return { draft: { ...draft, text: e.text }, send: null };
      return { draft: { key: e.key, text: e.text, unit: e.unit, unitLabel: e.unitLabel }, send: draft };
    case 'commit': return { draft: null, send: draft };
    case 'focus': return draft && draft.key !== e.key ? { draft: null, send: draft } : { draft, send: null };
    case 'escape': return { draft: null, send: null };
    case 'rows': return draft && !e.inputs.has(draft.key) ? { draft: null, send: null } : { draft, send: null };
  }
}
