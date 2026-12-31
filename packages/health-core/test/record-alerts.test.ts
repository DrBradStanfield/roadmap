// US-73 AC31: the record screen's `alerts`, on both the direct builder and the iPhone's door. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { addCreatinine, addLabEgfr, baseRecord, withBp } from '../src/record-plan.fixtures';
import { correctValue } from '../src/record-edits';
import { createLabValue, type RoadmapFile } from '../src/roadmap-file';
import { screenCallers } from './record-screen.test-helpers';

const NOW = '2026-09-20T01:00:00.000Z';
const woman = (profile: Partial<RoadmapFile['profile']> = {}) => baseRecord({ sex: 'female', birthYear: 1966, heightCm: 165, ...profile });
const bleeding = (file: RoadmapFile, answer = 'yes_need_to_report'): RoadmapFile => ({ ...file, screenings: { ...file.screenings, endometrialAbnormalBleeding: answer } as RoadmapFile['screenings'] });
const noPressure = (file: RoadmapFile): RoadmapFile => ({ ...file, measurements: file.measurements.filter((m) => !m.metricType.endsWith('_bp')) });
const CRISIS = 'bp-crisis';
const BLEEDING = 'screening-endometrial-bleeding';

describe.each(screenCallers(NOW, 'alerts'))('$name (US-73 AC31)', ({ draw }) => {
  const shown = (file: RoadmapFile) => draw(JSON.stringify(file));
  const ids = (file: RoadmapFile) => shown(file).alerts?.map((s) => s.id);

  it.each<[string, RoadmapFile, string[] | undefined]>([
    ['179/119', withBp(woman(), 179, 119), undefined],
    ['180/70', withBp(woman(), 180, 70), [CRISIS]],
    ['150/120', withBp(woman(), 150, 120), [CRISIS]],
    // Wrong way up: the full plan leaves the pair out and asks to check it, so no card.
    ['110/120', withBp(woman(), 110, 120), undefined],
    ['stage 2, 162/101', withBp(woman(), 162, 101), undefined],
    ['no blood pressure', noPressure(woman()), undefined],
    ['bleeding to report', bleeding(woman()), [BLEEDING]],
    ['bleeding already reported', bleeding(woman(), 'yes_reported'), undefined],
    ['bleeding under the age the plan asks from', bleeding(woman({ birthYear: 1996 })), undefined],
    ['both', bleeding(withBp(woman(), 186, 122)), [CRISIS, BLEEDING]],
    ['no height, both', bleeding(withBp(woman({ heightCm: undefined }), 186, 122)), [CRISIS, BLEEDING]],
    ['no birth year, a crisis reading', withBp(woman({ birthYear: undefined, birthMonth: undefined }), 186, 122), [CRISIS]],
    ['under 18, whose full plan is one adults-only card', withBp(woman({ birthYear: 2014 }), 186, 122), undefined],
  ])('%s', (_name, file, expected) => {
    expect(ids(file)).toEqual(expected);
  });

  it('leaves the field out when no card shows', () => {
    expect(shown(woman())).not.toHaveProperty('alerts');
  });

  it('shows with no plan, and each card once', () => {
    const screen = shown(bleeding(withBp(woman({ heightCm: undefined }), 186, 122)));
    expect(screen.plan).toMatchObject({ planError: true });
    const planned = shown(bleeding(withBp(woman(), 186, 122)));
    if (!('sections' in planned.plan)) throw new Error('Expected a plan');
    for (const id of [CRISIS, BLEEDING]) expect(JSON.stringify(planned).split(`"id":"${id}"`)).toHaveLength(2);
    expect(planned.alerts).toEqual(screen.alerts);
  });

  it('US-73 AC31 dates only the pressure card from the saved pair, however old', () => {
    const file = bleeding(withBp(woman(), 186, 122));
    for (const row of file.measurements) if (row.metricType.endsWith('_bp')) row.recordedAt = '2024-03-03';
    const [pressure, report] = shown(file).alerts!;
    expect(pressure.readingDate).toBe('Reading from 3 March 2024');
    expect(report).not.toHaveProperty('readingDate');
  });

  it('a corrected reading clears the card', () => {
    let file = withBp(woman(), 186, 80);
    expect(ids(file)).toEqual([CRISIS]);
    const id = file.measurements.find((m) => m.metricType === 'systolic_bp')!.id;
    const corrected = correctValue(file, { id, newValue: 126, now: NOW });
    if (!corrected.ok) throw new Error(corrected.message);
    file = corrected.file;
    expect(ids(file)).toBeUndefined();
  });

  it('carries the words, the reason and the sources', () => {
    const [crisis, report] = shown(bleeding(withBp(woman(), 186, 122))).alerts!;
    expect(crisis).toMatchObject({ priority: 'urgent', title: 'Blood pressure in the crisis range' });
    expect(crisis.description).toMatch(/^Your BP of 186\/122 mmHg is dangerously high\./);
    expect(report).toMatchObject({ priority: 'urgent', title: 'Report abnormal uterine bleeding' });
    for (const card of [crisis, report]) {
      expect(card.reason).toBeTruthy();
      expect(card.references!.length).toBeGreaterThan(0);
    }
  });
});

describe.each(screenCallers(NOW, 'kidney'))('$name (US-73 AC31, US-77 AC15)', ({ draw }) => {
  const screen = (file: RoadmapFile) => draw(JSON.stringify(file));
  function labs(file: RoadmapFile, value = 20) {
    file = addLabEgfr(file, 20);
    file.labValues.push(createLabValue({ id: 'k', metricName: 'Potassium', value, unit: 'mmol/L',
      recordedAt: '2026-09-03T22:00:00Z', createdAt: NOW }));
    return file;
  }

  it('orders and dates all four cards once, even without height', () => {
    const file = labs(bleeding(withBp(woman(), 186, 122)));
    const planned = screen(file);
    expect(planned.alerts).toMatchObject([
      { id: CRISIS },
      { id: 'potassium-alert', priority: 'urgent', readingDate: 'Reading from 3 September 2026' },
      { id: 'egfr-low', priority: 'attention', readingDate: 'Reading from 1 July 2026' },
      { id: BLEEDING },
    ]);
    expect(JSON.stringify(planned.plan)).not.toMatch(/potassium-alert|egfr-low/);
    delete file.profile.heightCm;
    expect(screen(file)).toMatchObject({ plan: { planError: true }, alerts: planned.alerts });
    file.profile.birthYear = 2014;
    expect(screen(file).alerts).toBeUndefined();
  });

  it('dates a calculated result from creatinine and rejects outdated labs and impossible potassium', () => {
    const file = addCreatinine(labs(woman({ heightCm: undefined }), 20.1), 600);
    expect(screen(file).alerts).toMatchObject([{ id: 'egfr-low', readingDate: 'Reading from 15 August 2026' }]);
    delete file.profile.sex;
    expect(screen(file).alerts).toBeUndefined();
  });
});
