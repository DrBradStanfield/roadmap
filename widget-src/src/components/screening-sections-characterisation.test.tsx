// @vitest-environment jsdom
/**
 * SH-PLAN-5 (characterisation, written on main's code): which screening sections the web draws, for the plan
 * fixture records (plan-records.fixture.ts) and records on each screening's age edge, a birthday this month or
 * next at the test clock. The panel draws the sections supplied by the record screen.
 * Run under TZ=UTC, America/Los_Angeles and Pacific/Auckland: one snapshot for all three.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { HealthInputs } from '@roadmap/health-core/types';
import { labEgfrOf, withLabEgfr } from '@roadmap/health-core/plan';
import { planFromInputs } from '@roadmap/health-core/plan-from-inputs';
import { medicationsToInputs, mergeLongitudinalInputs, screeningsToInputs, rawDose } from '@roadmap/health-core/mappings';
import { localDay, dayOf } from '@roadmap/health-core/merge';
import { unitSystemOf } from '@roadmap/health-core/units';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../../packages/health-core/src/adapter';
import type { FileScreenings, RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { applyEdit, newRecord } from '../../../ios/engine/my-data';
import { RoadmapStore } from '../storage/roadmap-store';
import { panelForms } from '../testing/panel-forms';
import { InputPanel } from './InputPanel';
import type { FormSlots } from './MyHealth';
import { NOW, RECORDS } from './plan-records.fixture';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });
afterEach(cleanup);

type Profile = { sex?: 'male' | 'female'; birthYear?: number; birthMonth?: number; height?: number };
/** A record with this profile, a weight, and these screening answers. NOW is 15 Nov 2026: month 11 has had its birthday, 12 has not. */
function edge(profile: Profile, screenings: Partial<FileScreenings> = {}): () => RoadmapFile {
  return () => {
    let file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    for (const edit of [{ kind: 'profile', ...profile }, { kind: 'add', metric: 'weight', value: 70, day: NOW.slice(0, 10) }]) {
      const out = applyEdit(file, edit as Parameters<typeof applyEdit>[1], NOW);
      if (!out.ok) throw new Error(out.message);
      file = out.file;
    }
    return { ...file, screenings: { ...file.screenings, ...screenings } };
  };
}
const F = (birthYear: number, birthMonth: number, s?: Partial<FileScreenings>) => edge({ sex: 'female', birthYear, birthMonth, height: 165 }, s);
const M = (birthYear: number, birthMonth: number, s?: Partial<FileScreenings>) => edge({ sex: 'male', birthYear, birthMonth, height: 178 }, s);

/** Each group's edge (screening-rules.ts): cervical 25, colorectal 35 and 85, breast 40, prostate and endometrial 45,
 *  lung 50 and 80, DEXA women 50 and men 60; a birthday this month (on the edge) and next month (a year short). */
const EDGES: Record<string, () => RoadmapFile> = {
  woman25ThisMonth: F(2001, 11), woman24TurningNextMonth: F(2001, 12),
  man35ThisMonth: M(1991, 11), man34TurningNextMonth: M(1991, 12),
  woman40ThisMonth: F(1986, 11), woman39TurningNextMonth: F(1986, 12),
  woman45ThisMonth: F(1981, 11), woman44TurningNextMonth: F(1981, 12),
  man45ThisMonth: M(1981, 11), man44TurningNextMonth: M(1981, 12),
  woman50ThisMonth: F(1976, 11), woman49TurningNextMonth: F(1976, 12),
  man50ThisMonth: M(1976, 11), man49TurningNextMonth: M(1976, 12),
  man60ThisMonth: M(1966, 11), man59TurningNextMonth: M(1966, 12),
  man81ThisMonth: M(1945, 11), man80TurningNextMonth: M(1945, 12),
  man81ThisMonthLdct: M(1945, 11, { lungScreening: 'annual_ldct' }), man81ThisMonthAbnormalCt: M(1945, 11, { lungResult: 'abnormal' }),
  woman86ThisMonth: F(1940, 11), woman85TurningNextMonth: F(1940, 12),
  // No sex at 86: only a stored LDCT answer keeps a group (lung past 80, US-07 AC1g), so the answer alone opens the section.
  noSexAge86: edge({ birthYear: 1940, birthMonth: 11, height: 170 }), noSexAge86Ldct: edge({ birthYear: 1940, birthMonth: 11, height: 170 }, { lungScreening: 'annual_ldct' }),
  noSexAge66: edge({ birthYear: 1960, height: 170 }), noSexAge66Dexa: edge({ birthYear: 1960, height: 170 }, { dexaScreening: 'dexa_scan' }),
  noBirthYear: edge({ sex: 'female', height: 165 }),
  birthYearOnly45: edge({ sex: 'female', birthYear: 1981, height: 165 }),
};

/** Keep the original fixture ages while rendering the record questions. */
async function webSide(file: RoadmapFile) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  const inputs: Partial<HealthInputs> = store.getPrefillInputs();
  const latest = store.loadLatestMeasurements();
  const previous = latest.previousMeasurements;
  const { waistCm: _w, systolicBp: _s, diastolicBp: _d, ...confirmed } = inputs;
  const effective = mergeLongitudinalInputs(confirmed, previous);
  const inputDay = (field: keyof HealthInputs, metric: string) => {
    const saved = previous.find((m) => m.metricType === metric);
    return (confirmed as Partial<HealthInputs>)[field] !== undefined || !saved ? null : dayOf(saved.recordedAt);
  };
  const today = localDay(new Date());
  const planInputs = withLabEgfr(effective, inputDay('creatinine', 'creatinine'), labEgfrOf(store.loadLabValues()), today);
  const unitSystem = unitSystemOf(file.profile);
  const basis = planInputs.heightCm ? planFromInputs({
    inputs: planInputs, unitSystem, medications: medicationsToInputs(latest.medications, rawDose),
    screenings: screeningsToInputs(latest.screenings, new Date()), psaRows: store.loadAllHistory(), unitOverrides: {}, now: new Date(),
  }).basis : null;
  const forms = panelForms(basis?.screeningAge, inputs.sex, latest.screenings);
  return { inputs, basis, forms, medications: latest.medications, screenings: latest.screenings, unitSystem };
}

/** InputPanel's two screening slots, drawn as My health draws them: a slot that returns anything draws its section. */
function drawnScreenings(web: Awaited<ReturnType<typeof webSide>>): string[] {
  const props = {
    children: (form: FormSlots) => <>{web.forms.screenings.map(section =>
      <div key={section.id} data-section={section.id}>{form.screening(section)}</div>)}</>,
    inputs: web.inputs, onChange: vi.fn(), errors: {}, unitSystem: web.unitSystem,
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: web.medications, onMedicationChange: vi.fn(), screenings: web.screenings, onScreeningChange: vi.fn(),
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true }, planBasis: web.basis, forms: web.forms,
  };
  const { container, unmount } = render(<InputPanel {...(props as unknown as Parameters<typeof InputPanel>[0])}/>);
  const drawn = [...container.querySelectorAll('[data-section]')].filter(el => el.querySelector('.screening-group'));
  unmount();
  return drawn.map(el => el.getAttribute('data-section')!);
}

describe('screening sections at the full plan fixture ages (SH-PLAN-5)', () => {
  it('every record', async () => {
    const table: Record<string, unknown> = {};
    for (const [name, build] of Object.entries({ ...RECORDS, ...EDGES })) {
      const web = await webSide(build());
      const drawn = drawnScreenings(web);
      const held = web.forms.screenings.map((s) => s.id);
      table[name] = {
        screeningAge: web.basis?.screeningAge ?? null, drawn: drawn.join(' + ') || 'none', note: web.forms.screeningNote,
        ...(JSON.stringify(drawn) === JSON.stringify(held) ? {} : { differ: { held } }),
      };
    }
    await expect(JSON.stringify(table, null, 1)).toMatchFileSnapshot('./__snapshots__/screening-sections.json');
  });
});
