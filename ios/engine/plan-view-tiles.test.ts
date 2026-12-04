// US-25 AC22 (re-check F1): a tile the engine cannot draw never blanks the plan.
// statTiles is mocked to throw, so screenJson must still return the sections.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { withAppAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import { computePlan } from '../../packages/health-core/src/plan';
import { planSections } from '../../packages/health-core/src/plan-sections';
import { screenJson } from './entry';
import { readRecord } from './my-data';

vi.mock('../../packages/health-core/src/stat-tiles', () => ({
  statTiles: () => { throw new Error('tiles broken on purpose'); },
}));

const NOW = '2026-10-21T08:00:00.000Z';
const record = readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8');

describe('screenJson when statTiles throws (US-25 AC22)', () => {
  it('gives no tiles and the sections intact', () => {
    const view = JSON.parse(screenJson(record, NOW, 'phone', '{}')).plan;
    expect(view.tiles).toEqual([]);
    // The sections the screen draws: the alcohol question rides on its card (US-60 AC7), and the
    // sample has that card since US-07 AC28 (no waist, BMI 25 to 29.9).
    const plan = computePlan(readRecord(record, NOW, 'phone'), new Date(NOW));
    const sections = JSON.parse(JSON.stringify(planSections(withAppAlcoholQuestion(plan.results.suggestions, plan.inputs.alcohol, false))));
    expect(sections.length).toBeGreaterThan(0);
    expect(view.sections).toEqual(sections);
  });
});
