// US-77 AC44: every guide has a link in context, decided once here; no Guides list.
import { describe, expect, it } from 'vitest';
import { ABOUT_PAGE_FOR_METRIC, LIBRARY_PAGES } from './index';
import { aboutPage, guideLink } from './links';
import { myData } from '../record-rows';
import { createEmptyFile, SCREENING_TEST_IDS } from '../roadmap-file';

/** The places the iPhone asks for a guide, each with the key it asks by. */
const file = createEmptyFile({ deviceId: 'test', now: '2026-12-20T00:00:00Z' });
const data = myData(file, '2026-12-20T00:00:00Z');
const valueKeys = [...data.vitals, ...data.bloodTests, data.psa].map((row) => row.metric);
const asked = {
  about: [...valueKeys, ...SCREENING_TEST_IDS],
  value: valueKeys,
  question: ['weight-sugar', 'protein', 'apob', 'blood-pressure'],
};

const reached = () => new Set([
  ...asked.about.map((key) => aboutPage(key)?.id),
  ...(['value', 'question'] as const).flatMap((place) => asked[place].map((key) => guideLink(place, key)?.id)),
].filter(Boolean));

describe('guides in context (US-77 AC44)', () => {
  it('every page in the library is linked from at least one place the iPhone draws', () => {
    const linked = reached();
    expect(LIBRARY_PAGES.map((page) => page.id).filter((id) => !linked.has(id))).toEqual([]);
  });

  it('US-79 AC36 keeps protein and urgent care but removes the export guide', () => {
    expect(guideLink('question', 'weight-sugar')).toEqual({ id: 'weight-waist', title: 'Weight and waist', label: 'Read the full guide' });
    expect(guideLink('question', 'protein')).toEqual({ id: 'protein', title: 'Protein', label: 'Read the full guide' });
    expect(guideLink('value', 'blood_pressure')).toEqual({ id: 'urgent-care', title: 'When to seek urgent care', label: 'When to seek urgent care' });
    expect(guideLink('record', 'export')).toBeNull();
  });

  it('no other place carries a guide, and an unknown place or key is null, never a prototype key', () => {
    for (const key of valueKeys.filter((key) => key !== 'blood_pressure')) expect(guideLink('value', key), key).toBeNull();
    for (const key of ['apob', 'blood-pressure']) expect(guideLink('question', key), key).toBeNull();
    for (const [place, key] of [['about', 'protein'], ['value', 'constructor'], ['__proto__', 'export'], ['record', 'toString'], ['', '']]) {
      expect(guideLink(place, key), `${place}/${key}`).toBeNull();
    }
  });

  it('a value page keyed by a metric the About table knows still keeps its About link', () => {
    expect(ABOUT_PAGE_FOR_METRIC.blood_pressure).toBe('blood-pressure');
  });
});
