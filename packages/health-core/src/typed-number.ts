// US-25 AC17b, AC33: how many digits each number box takes as it is typed. Field widths,
// not clinical limits: the engine's range check still decides what is saved. A keystroke
// guard cannot wait on the async engine, so each native client holds its own copy
// (iPhone: TypedNumber.swift), pinned to these by __fixtures__/typed-number-cases.json
// (typed-number-cases.test.ts).
import { SUPPLEMENT_DOSE_DECIMALS, SUPPLEMENT_DOSE_MAX } from './supplement-dose';

/** Per box: most digits before the decimal mark, most after it (0: no mark), and the
 *  largest value, inclusive, where one applies past the digit counts. */
export const TYPED_NUMBER_FIELDS = {
  /** Blood pressure: whole mmHg. */
  pressure: { whole: 3, decimals: 0 },
  /** A measurement or blood test: PSA's range ends at 10000. */
  value: { whole: 5, decimals: 3 },
  /** A supplement dose: vitamin D runs to 50,000 IU (US-06 AC25). */
  dose: { whole: 5, decimals: SUPPLEMENT_DOSE_DECIMALS, limit: SUPPLEMENT_DOSE_MAX },
} as const;
