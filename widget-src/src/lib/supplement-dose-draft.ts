import type { withDoseUnit } from '@roadmap/health-core/supplement-sheet';

type Read = ReturnType<typeof withDoseUnit>;
type NeedsUnit = Extract<Read, { kind: 'needsUnit' }>;

// What a dose box holds beyond the saved dose. No draft: the box shows the saved dose.
// `start` is the dose from before this edit, `stored` the newest saved one.
export type DoseDraft = { text: string; start: number | null; stored: number | null } & (
  | { kind: 'sent'; dose: number | null }
  | { kind: 'refused' }
  | { kind: 'held'; needs: NeedsUnit; named?: string } // Not saved: no unit is picked. `named` is the unit typed with it.
  | { kind: 'asking'; needs: NeedsUnit } // The entry is finished. The question moves the list, so it waits for the end of a press.
  | { kind: 'asked'; needs: NeedsUnit });

export type DoseDraftEvent =
  | { type: 'typed'; text: string; read: Read; named?: string; stored: number | null }
  | { type: 'blurred'; stored: number | null } // Also when only the tab is switched.
  | { type: 'finished' } // Enter, or the box left. The caller saves a held dose with the unit named in it.
  | { type: 'pressOver' }
  | { type: 'picked' } // A unit, in this row's menu. The caller saves it.
  | { type: 'synced'; stored: number | null; unit: string | null } // The saved row, after any change here or elsewhere.
  | { type: 'removed' }
  | { type: 'cleared' }; // Erased, or the supplement added again.

export function doseTransition(draft: DoseDraft | undefined, event: DoseDraftEvent): DoseDraft | undefined {
  if (event.type === 'typed') {
    const { text, read, named, stored } = event;
    const typed = { text, start: draft ? draft.start : stored, stored };
    if (read.kind === 'needsUnit') return { ...typed, kind: 'held', needs: read, named };
    return read.kind === 'send' ? { ...typed, kind: 'sent', dose: read.dose } : { ...typed, kind: 'refused' };
  }
  if (!draft) return undefined;
  const { text, start, stored } = draft;
  switch (event.type) {
    case 'blurred': return { ...draft, start: event.stored };
    case 'finished':
      if (draft.kind !== 'held') return draft;
      return draft.named ? undefined : { text, start, stored, kind: 'asking', needs: draft.needs };
    case 'pressOver':
    case 'removed': return draft.kind === 'asking' ? { ...draft, kind: 'asked' } : draft;
    case 'picked': return draft.kind === 'refused' ? draft : undefined;
    case 'synced': {
      const now = { start: event.stored, stored: event.stored };
      // A unit picked elsewhere: "400 mg" stays, refused. A number alone gives way to the saved dose.
      if ('needs' in draft && event.unit) return draft.kind === 'held' && draft.named ? { text, ...now, kind: 'refused' } : undefined;
      if (stored === event.stored) return draft;
      // Keep refused text across syncs, and roll back to the newest outside dose. Our own partial saves leave `start` intact.
      if (draft.kind !== 'sent') return { ...draft, ...now };
      return draft.dose === event.stored ? { ...draft, stored: event.stored } : undefined;
    }
    case 'cleared': return undefined;
  }
}
