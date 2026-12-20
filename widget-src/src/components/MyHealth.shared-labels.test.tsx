// @vitest-environment jsdom
/** US-73 AC23 and US-77 AC48: the web's My health draws what health-core decides, never its own copy. The section
 *  headings and shortcut words come from TOPICS, and whether Blood tests lists a saved PSA from planRows.listsPsa.
 *  The shared table and field are wrapped here so their answers are marked (headings and shortcuts) or flipped (PSA):
 *  a web that kept its own words or its own PSA rule fails. Rendered whole over a real store; synthetic records. */
import { describe, expect, it, vi } from 'vitest';
import { DAY, RECORDS, rowNamed, show } from './HealthTool.my-health.test-helpers';
import { seedGuest } from '../testing/health-tool-harness';

const flip = vi.hoisted(() => ({ psa: false }));
vi.mock('@roadmap/health-core/plan-sections', async (original) => {
  const real = await original<typeof import('@roadmap/health-core/plan-sections')>();
  return { ...real, TOPICS: real.TOPICS.map((t) => ({ ...t, title: `${t.title}.`, shortcut: `${t.shortcut}!` })) };
});
vi.mock('@roadmap/health-core/record-plan-rows', async (original) => {
  const real = await original<typeof import('@roadmap/health-core/record-plan-rows')>();
  return {
    ...real,
    phonePlanRows: (...args: Parameters<typeof real.phonePlanRows>) => {
      const rows = real.phonePlanRows(...args);
      return flip.psa ? { ...rows, listsPsa: !rows.listsPsa } : rows;
    },
  };
});

const woman = async () => {
  await seedGuest({ sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 3, unitSystem: 'si' }, [['weight', 70], ['psa', 1.2]], [], DAY);
};
const man = RECORDS['a man of 66 who will screen, PSA 6.5, a former smoker'];
const psaRow = async (record: () => Promise<void>) => rowNamed(await show(record), '[data-topic="bloodTests"]', 'PSA');

describe('US-73 AC23: headings and shortcuts from the shared table', () => {
  it('each heading and each shortcut says the table\'s words', async () => {
    const view = await show(man);
    const pills = [...view.container.querySelectorAll('.mh-pills .mh-pill')].map((p) => p.textContent);
    expect(pills).toEqual(['Blood tests!', 'Screening!', 'Supplements!']);
    expect(view.container.querySelector('#mh-topic-screening')!.textContent).toBe('Cancer screening.');
    expect(view.container.querySelector('#mh-topic-bloodTests')!.textContent).toBe('Blood tests.');
  });
});

describe('US-77 AC48: a saved PSA under Blood tests, as the shared field says', () => {
  it('listed for a woman, whom no prostate question asks; not for a man the question asks', async () => {
    expect(await psaRow(woman)).toBeTruthy();
    expect(await psaRow(man)).toBeUndefined();
  });

  it('the field, not the web, decides: flipped, the rows flip too', async () => {
    flip.psa = true;
    expect(await psaRow(man)).toBeTruthy();
    expect(await psaRow(woman)).toBeUndefined();
    flip.psa = false;
  });
});
