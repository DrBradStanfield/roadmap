// US-03 AC4, AC5. The blood-test grid's save line: saving hides the rest,
// an invalid cell outranks a refused one, and a valid cell keeps the tick.
export type MatrixSaveLine =
  | { kind: 'saving'; tick: false }
  | { kind: 'clear' | 'invalid' | 'refused'; tick: boolean };

export function matrixSaveLine(saving: boolean, ready: boolean, invalid: boolean, refused: boolean): MatrixSaveLine {
  if (saving) return { kind: 'saving', tick: false };
  return { kind: invalid ? 'invalid' : refused ? 'refused' : 'clear', tick: ready };
}
