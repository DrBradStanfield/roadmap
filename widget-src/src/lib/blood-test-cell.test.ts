import { describe, it, expect, vi } from 'vitest';
import type React from 'react';
import { fromCanonicalValue, toCanonicalValue } from '@roadmap/health-core/units';
import { formatDisplayValue } from '@roadmap/health-core/units-display';
import { formatLabValue } from '@roadmap/health-core/lab-series';
import { parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { readTypedValue, sameAsSaved, validateTypedValue } from './blood-test-cell';

// ---------------------------------------------------------------------------
// Bug: user typed a value in the Lp(a) text box, hit Enter, the value
// "disappeared". Diagnosis: user typed something out-of-range for the unit
// (e.g. mg/dL number in an mmol/L field). validateTypedValue rejected it,
// the cell rendered a tiny "Max 22.6" message with no unit context, and the
// user could not tell why the value was rejected.
//
// Fix: include the display unit label in the error message so the user
// sees the actual constraint ("Max 22.6 mmol/L" — clearly the wrong unit
// for the value they typed).
// ---------------------------------------------------------------------------

describe('validateTypedValue — error text includes the display unit', () => {
  it('triglycerides above SI max includes "mmol/L"', () => {
    const { error } = validateTypedValue('triglycerides', '100', 'si');
    expect(error).toMatch(/mmol\/L/);
  });

  it('triglycerides above conventional max includes "mg/dL"', () => {
    const { error } = validateTypedValue('triglycerides', '5000', 'conventional');
    expect(error).toMatch(/mg\/dL/);
  });

  it('Lp(a) above SI max includes "nmol/L"', () => {
    const { error } = validateTypedValue('lpa', '1000', 'si');
    expect(error).toMatch(/nmol\/L/);
  });

  it('LDL above SI max includes "mmol/L"', () => {
    const { error } = validateTypedValue('ldl', '50', 'si');
    expect(error).toMatch(/mmol\/L/);
  });

  it('creatinine below min includes "µmol/L"', () => {
    expect(validateTypedValue('creatinine', '5', 'si').error).toBe('Min 10 µmol/L');
  });

  it('US-02 AC4: a sign gets syntax guidance before a range error', () => {
    expect(validateTypedValue('hba1c', '-1', 'si').error)
      .toBe('Type one decimal number, without signs, < > or spaces');
  });

  it('valid in-range value returns no error', () => {
    expect(validateTypedValue('triglycerides', '1.5', 'si').error).toBeNull();
    expect(validateTypedValue('lpa', '100', 'si').error).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Reported bug: entering weight 155 lbs (a clearly valid ~70 kg) in US
// conventional units was said to be rejected with "weight needs to be at least
// 44 lbs" and the field blanked. The suspected mechanism was the SI min (20 kg)
// being compared against the raw conventional number. These tests pin the
// CORRECT behaviour: the bound is always evaluated in the ACTIVE display unit,
// so 155 lbs passes and only a value genuinely below the unit's own minimum
// fails (with the bound expressed in that unit).
// ---------------------------------------------------------------------------

describe('validateTypedValue — weight bounds evaluated in the active unit', () => {
  it('accepts 155 lbs in conventional units (the reported value)', () => {
    expect(validateTypedValue('weight', '155', 'conventional').error).toBeNull();
  });

  it('accepts the equivalent 70 kg in SI units', () => {
    expect(validateTypedValue('weight', '70', 'si').error).toBeNull();
  });

  it('rejects a value below the conventional minimum, expressed in lbs', () => {
    // 30 lbs is below the 45 lbs floor (20 kg is 44.09 lbs, rounded inward).
    const { error } = validateTypedValue('weight', '30', 'conventional');
    expect(error).toBe('Min 45 lbs');
  });

  it('rejects a value below the SI minimum, expressed in kg', () => {
    const { error } = validateTypedValue('weight', '15', 'si');
    expect(error).toBe('Min 20 kg');
  });

  it('does not apply the SI 20-kg floor to a conventional number', () => {
    // 25 lbs (≈11 kg) is below BOTH floors, but the error must be the lbs floor,
    // never "Min 20 kg" — i.e. the conventional number is not measured against SI.
    const { error } = validateTypedValue('weight', '25', 'conventional');
    expect(error).toMatch(/lbs/);
    expect(error).not.toMatch(/kg/);
  });

  it('accepts waist values in conventional inches without SI-cm confusion', () => {
    expect(validateTypedValue('waist', '36', 'conventional').error).toBeNull();
    expect(validateTypedValue('waist', '90', 'si').error).toBeNull();
  });
});

// US-02 AC4/AC6 (2026-08-07): numeric-only keystroke filtering + systolic
// auto-advance. blockBadNumericKeys previously blocked ONLY -,+,e,E — letters
// sailed through on text-type inputs (and Safari's type="number").
import { blockBadNumericKeys, blockNonIntegerKeys, bpDiaAdvance, bpSysAdvance } from './blood-test-cell';

function key(k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) {
  return {
    key: k,
    ctrlKey: false, metaKey: false, altKey: false, ...mods,
    preventDefault: vi.fn(),
  } as unknown as React.KeyboardEvent<HTMLInputElement> & { preventDefault: ReturnType<typeof vi.fn> };
}

describe('blockBadNumericKeys — decimal fields (US-02 AC4)', () => {
  it.each(['a', 'z', 'B', ' ', '/', '-', '+', 'e', 'E', '%'])('blocks %j', (k) => {
    const e = key(k);
    blockBadNumericKeys(e);
    expect(e.preventDefault).toHaveBeenCalled();
  });
  it.each(['0', '9', '.', ','])('allows %j', (k) => {
    const e = key(k);
    blockBadNumericKeys(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
  it.each(['Backspace', 'Tab', 'ArrowLeft', 'Enter', 'Delete', 'Home'])('allows control key %j', (k) => {
    const e = key(k);
    blockBadNumericKeys(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
  it('allows shortcuts (cmd/ctrl+a, ctrl+v)', () => {
    for (const mods of [{ metaKey: true }, { ctrlKey: true }]) {
      const e = key('a', mods);
      blockBadNumericKeys(e);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
  });
});

describe('blockNonIntegerKeys — integer fields like BP (US-02 AC4)', () => {
  it.each(['a', '.', ',', '-', 'e', ' '])('blocks %j', (k) => {
    const e = key(k);
    blockNonIntegerKeys(e);
    expect(e.preventDefault).toHaveBeenCalled();
  });
  it.each(['0', '5', '9'])('allows digit %j', (k) => {
    const e = key(k);
    blockNonIntegerKeys(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
  it.each(['Backspace', 'Tab', 'ArrowLeft', 'Enter', 'Delete', 'Home'])('allows control key %j', (k) => {
    const e = key(k);
    blockNonIntegerKeys(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
  it('allows shortcuts (cmd/ctrl combos)', () => {
    for (const mods of [{ metaKey: true }, { ctrlKey: true }]) {
      const e = key('v', mods);
      blockNonIntegerKeys(e);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
  });
});

describe('bpDiaAdvance — diastolic → the next reading (US-75 AC2)', () => {
  it('moves on at a complete diastolic: two digits 40-99, three digits 100-150', () => {
    for (const t of ['40', '80', '99', '100', '150']) expect(bpDiaAdvance(t)).toBe('advance');
  });
  it('stays on a prefix, out of range, or not digits', () => {
    for (const t of ['', '8', '10', '15', '39', '151', '999', '8a', '1000']) expect(bpDiaAdvance(t)).toBe('stay');
  });
});

describe('bpSysAdvance — systolic → diastolic auto-advance (US-02 AC6)', () => {
  it('advances immediately on an unambiguous in-range 3-digit systolic', () => {
    expect(bpSysAdvance('120')).toBe('advance');
    expect(bpSysAdvance('100')).toBe('advance');
    expect(bpSysAdvance('250')).toBe('advance');
  });
  it('defers on a plausible 2-digit systolic that could gain a third digit', () => {
    expect(bpSysAdvance('85')).toBe('defer'); // valid 85, but could become 850? no — 85x invalid; still a complete plausible value typed slowly
    expect(bpSysAdvance('60')).toBe('defer');
    expect(bpSysAdvance('99')).toBe('defer');
  });
  it('stays on prefixes and out-of-range values', () => {
    expect(bpSysAdvance('1')).toBe('stay');
    expect(bpSysAdvance('12')).toBe('stay'); // prefix of 120
    expect(bpSysAdvance('25')).toBe('stay'); // prefix of 250
    expect(bpSysAdvance('999')).toBe('stay');
    expect(bpSysAdvance('300')).toBe('stay');
    expect(bpSysAdvance('')).toBe('stay');
    expect(bpSysAdvance('abc')).toBe('stay');
  });
});

// US-03 AC3 / US-04 AC1: a typed value that changes nothing writes nothing.
// "Nothing" is judged without rounding the number typed: every surface used to
// round it to the displayed precision first, so 3.24 over a shown 3.2 read as
// unchanged and the correction was dropped without a word.
describe('sameAsSaved — a typed value that changes nothing', () => {
  it('3.24 typed over a shown 3.2 is a change', () => {
    expect(sameAsSaved(3.24, '3.2', 3.24, 3.2)).toBe(false);
  });

  it('the shown number typed again, in any spelling, is not', () => {
    for (const typed of ['3.2', '3.20', ' 3,2 ']) {
      const n = parseLocalisedNumber(typed)!;
      expect(sameAsSaved(n, '3.2', n, 3.2)).toBe(true);
    }
  });

  it('a lab value typed as it is displayed (1.17) over a stored 1.1655 is not', () => {
    expect(sameAsSaved(1.17, formatLabValue(1.1655), 1.17, 1.1655)).toBe(true);
  });

  it('the stored value itself, back from another unit, is not', () => {
    const stored = 3.4; // mmol/L, shown in mg/dL as 131
    const typed = fromCanonicalValue('ldl', stored, 'conventional');
    expect(sameAsSaved(typed, formatDisplayValue('ldl', stored, 'conventional'), toCanonicalValue('ldl', typed, 'conventional'), stored)).toBe(true);
  });

  it('a change the other unit would round away is a change', () => {
    const typed = 130; // mg/dL, over a shown 131 (3.4 mmol/L); both read 3.4 mmol/L
    expect(sameAsSaved(typed, formatDisplayValue('ldl', 3.4, 'conventional'), toCanonicalValue('ldl', typed, 'conventional'), 3.4)).toBe(false);
  });
});

// US-02 AC7: "1,234" is read in the unit it is typed in. One reading inside
// that unit's input range is used; otherwise the cell asks.
describe('an ambiguous comma in a typed cell (US-02 AC7)', () => {
  const ASK = 'Did you mean 1234 or 1.234?';

  it('asks when both readings are inside the range (triglycerides in mg/dL, 0-2000)', () => {
    expect(validateTypedValue('triglycerides', '1,234', 'conventional').error).toBe(ASK);
    expect(readTypedValue('triglycerides', '1,234', 'conventional')).toBeUndefined();
  });

  // Adversary R1: only thousands are ever chosen, when the decimal reading is
  // below the range; the decimal reading always asks, as 2,500 mg/dL did not.
  it('reads thousands where the decimal reading is below the range, and asks for the decimal one', () => {
    expect(readTypedValue('creatinine', '1,234', 'si')).toBe(1234); // 10-2650 µmol/L
    expect(validateTypedValue('creatinine', '1,234', 'si').error).toBeNull();
    expect(validateTypedValue('triglycerides', '1,234', 'si').error).toBe(ASK); // 0-22.6 mmol/L
    expect(validateTypedValue('triglycerides', '2,500', 'conventional').error).toBe('Did you mean 2500 or 2.5?');
    expect(validateTypedValue('lpa', '1,050', 'si').error).toBe('Did you mean 1050 or 1.05?');
    expect(validateTypedValue('ldl', '1,234', 'conventional').error).toBe(ASK);
    expect(readTypedValue('creatinine', '1,234', 'conventional')).toBeUndefined(); // 0.1-30 mg/dL
  });

  it('asks when neither reading is inside the range', () => {
    expect(validateTypedValue('weight', '1,234', 'si').error).toBe(ASK);
  });

  it('keeps unambiguous forms and range-checks grouped thousands', () => {
    expect(readTypedValue('triglycerides', '1,2', 'conventional')).toBe(1.2);
    expect(readTypedValue('triglycerides', '12,5', 'conventional')).toBe(12.5);
    expect(readTypedValue('triglycerides', '1234', 'conventional')).toBe(1234);
    expect(readTypedValue('triglycerides', '1.234', 'conventional')).toBe(1.234);
    expect(validateTypedValue('triglycerides', '1,234,567', 'conventional').error).toBe('Max 2000 mg/dL');
  });
});

// US-03 AC7 (Brad, 2026-10-31): the cell says a lipid of 0 is refused before save.
describe('US-03 AC7 — validateTypedValue refuses 0 for lipids and ApoB, takes it for PSA and Lp(a)', () => {
  it('LDL 0 in either unit reads "Must be above 0"', () => {
    expect(validateTypedValue('ldl', '0', 'si').error).toBe('Must be above 0 mmol/L');
    expect(validateTypedValue('ldl', '0', 'conventional').error).toBe('Must be above 0 mg/dL');
    expect(validateTypedValue('apob', '0', 'si').error).toBe('Must be above 0 g/L');
  });

  it('a tiny positive LDL is fine, and PSA and Lp(a) take 0', () => {
    expect(validateTypedValue('ldl', '0.2', 'si').error).toBeNull();
    expect(validateTypedValue('psa', '0', 'si').error).toBeNull();
    expect(validateTypedValue('lpa', '0', 'si').error).toBeNull();
  });
});

import { mayStillFit } from './blood-test-cell';

describe('mayStillFit: a range error waits while more digits could fix it (US-02 AC9)', () => {
  it.each([
    ['19', 50, 250, true],   // height, on the way to 190
    ['1', 50, 250, true],
    ['9', 20, 300, true],    // weight 90
    ['6', 60, 250, true],    // systolic 60 to 69
    ['3', 40, 200, false],   // waist: 30s too small, 300s too big
    ['5', 60, 250, false],   // systolic: no 50s, and 500 is over
    ['300', 50, 250, false], // too big already
    ['0', 50, 250, false],
    ['19.', 50, 250, false], // a decimal point: no more whole digits
    ['', 50, 250, false],
  ])('%s in %s to %s: %s', (typed, min, max, expected) => {
    expect(mayStillFit(typed, min, max)).toBe(expected);
  });
});
