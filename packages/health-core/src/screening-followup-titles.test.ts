// US-07 AC31: the follow-up card titles name each screening as the rest of the plan does. DEXA is an acronym,
// so its titles read "DEXA ...", not "Dexa ...". Every follow-up title the golden's records produce is listed,
// so a change to any other screening's title fails here too.
process.env.TZ = 'Pacific/Auckland';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GOLDEN_NOW, screeningGolden } from './screening-rules.fixtures';

describe('US-07 AC31: screening follow-up card titles', () => {
  let titles: string[];
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: GOLDEN_NOW });
    const cards = Object.values(screeningGolden((d) => vi.setSystemTime(d)).cards as Record<string, string>);
    titles = [...new Set(cards
      .filter((c) => /^screening-\w+-followup \[(info|attention)\]/.test(c))
      .map((c) => c.replace(/^\S+ \[\w+\] /, '').replace(/ :: [\s\S]*$/, ''))
      .filter((t) => / (follow-up scheduled|screening overdue|screening up to date)$/.test(t)))].sort();
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it('DEXA titles read "DEXA"; the other screenings\' titles are unchanged', () => {
    expect(titles).toEqual([
      'Breast follow-up scheduled', 'Breast screening overdue', 'Breast screening up to date',
      'Cervical follow-up scheduled', 'Cervical screening overdue', 'Cervical screening up to date',
      'Colorectal follow-up scheduled', 'Colorectal screening up to date',
      'DEXA follow-up scheduled', 'DEXA screening overdue', 'DEXA screening up to date',
      'Lung follow-up scheduled', 'Lung screening overdue', 'Lung screening up to date',
    ]);
  });
});
