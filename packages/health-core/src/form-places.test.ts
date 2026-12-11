/**
 * US-62 AC54: the form's places, one state. The table holds every state against
 * every render (256 rows), written from InputPanel's refs as they were before
 * (weightShown, weightTyped, yearShown). InputPanel.form-places.test.tsx pins
 * what the person sees, render by render.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORM_PLACES_START, transition, weightBesideHeight, type FormPlaces, type FormRender } from './form-places';

interface Case { state: FormPlaces; render: FormRender; next: FormPlaces }
const { cases } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/form-places-cases.json'), 'utf8')) as { cases: Case[] };

describe('US-62 AC54: where the weight and the birth year sit', () => {
  it('follows the table for every state and render', () => {
    expect(cases).toHaveLength(256);
    for (const c of cases) expect(transition(c.state, c.render), JSON.stringify(c)).toEqual(c.next);
  });

  it('starts apart and hidden', () => {
    expect(FORM_PLACES_START).toEqual({ weight: { phase: 'apart' }, year: { phase: 'hidden' } });
  });

  it('puts the weight beside the height while asked, or typed and About you is high', () => {
    const at = (weight: FormPlaces['weight']) => weightBesideHeight({ weight, year: { phase: 'hidden' } });
    expect([at({ phase: 'apart' }), at({ phase: 'beside' }), at({ phase: 'typed', beside: true }), at({ phase: 'typed', beside: false })])
      .toEqual([false, true, true, false]);
  });

  it('never changes the state it is given', () => {
    for (const c of cases) {
      const before = JSON.stringify(c.state);
      transition(c.state, c.render);
      expect(JSON.stringify(c.state)).toBe(before);
    }
  });
});
