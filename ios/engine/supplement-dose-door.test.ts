// US-06 AC35: the iPhone's supplement sheet asks what Save sends through the optional door supplementDoseSaveJson, as
// the app loads it (bundle.ts, the envelope). Every dose row of the shared table answers through the door as
// health-core's supplementDoseSave does; SupplementSheetTableTests replays the same rows in the app's real engine.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { engine } from './bundle';
import { SUPPLEMENT_DOSE_REFUSED } from '../../packages/health-core/src/supplement-dose';
import type { DoseSave } from '../../packages/health-core/src/supplement-sheet';

const { doses } = JSON.parse(readFileSync(join(__dirname, '../../packages/health-core/src/__fixtures__/supplement-sheet-cases.json'), 'utf8')) as
  { doses: { name: string; text: string; stored: number | null; shown?: string; save: DoseSave }[] };
const door = engine.supplementDoseSaveJson as (ask: string) => { ok: boolean; value?: string; kind?: string; reason?: string; message?: string };
const ask = (text: string, stored: number | null, shown = stored === null ? '' : String(stored)) => JSON.stringify({ text, stored, shown });

describe('supplementDoseSaveJson (US-06 AC35)', () => {
  it('holds rows of both kinds, a box filled in exponent form among them', () => {
    expect(doses.some((d) => d.save.kind === 'send') && doses.some((d) => d.save.kind === 'refused')).toBe(true);
    expect(doses.some((d) => d.shown?.includes('e'))).toBe(true);
  });

  it.each(doses)('$name', ({ text, stored, shown, save }) => {
    const answered = door(ask(text, stored, shown));
    if (save.kind === 'send') {
      expect(answered.ok).toBe(true);
      expect(JSON.parse(answered.value as string)).toEqual({ dose: save.dose });
    } else {
      expect(answered).toMatchObject({ ok: false, kind: 'refused', reason: 'invalid-value', message: SUPPLEMENT_DOSE_REFUSED });
    }
  });

  it('decides by the text the box was filled with, not by how JavaScript prints the dose', () => {
    expect(JSON.parse(door(ask('1e-05', 0.00001, '1e-05')).value as string)).toEqual({ dose: 0.00001 });
    expect(door(ask('1e-05', 0.00001))).toMatchObject({ ok: false, kind: 'refused' });
  });

  it('refuses an ask that does not read, never guessing a dose', () => {
    for (const bad of ['', '{}', JSON.stringify({ text: '5', shown: '' }), JSON.stringify({ text: '5', stored: '5', shown: '5' }),
      JSON.stringify({ text: '5', stored: null, shown: '', dose: 5 })]) {
      expect(door(bad), bad).toMatchObject({ ok: false, kind: 'failed' });
    }
  });
});
