import { describe, expect, it } from 'vitest';
import { createEmptyFile } from '../src/roadmap-file';
import { screenCallers } from './record-screen.test-helpers';

const now = '2026-12-01T12:00:00Z';
const device = 'due';
const psa = { prostateDiscussion: 'will_screen', prostateLastDate: '2021-10' };

describe.each(screenCallers(now, device))('US-73 AC30 $name', ({ draw }) => {
  function data(screenings: object, birthYear = 1971) {
    const file = createEmptyFile({ deviceId: device, now });
    Object.assign(file.profile, { sex: 'male', birthYear, birthMonth: 1, heightCm: 180 });
    Object.assign(file.screenings, screenings);
    return draw(JSON.stringify(file)).myData;
  }

  it('names PSA when it alone is overdue', () => {
    const rows = data(psa);
    expect(rows.testDates.psa).toBe('PSA test · Due now');
    expect(rows.firstDue).toEqual({ id: 'prostate', text: 'PSA test is due' });
  });

  it('counts colorectal after an older PSA', () => {
    expect(data({ ...psa, colorectalMethod: 'fit_annual', colorectalLastDate: '2024-09' }).firstDue)
      .toEqual({ id: 'prostate', text: 'PSA test is due and 1 more' });
  });

  it('does not call a DEXA scan due from a treatment review older than the newest scan', () => {
    const scan = { dexaScreening: 'dexa_scan', dexaLastDate: '2026-11', dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed' };
    const old = data({ ...scan, dexaFollowupDate: '2024-03' }, 1950);
    expect([old.firstDue, old.testDates.dexa]).toEqual([undefined, undefined]);
    expect(data({ ...scan, dexaLastDate: '2024-01', dexaFollowupDate: '2024-03' }, 1950).firstDue).toEqual({ id: 'dexa', text: 'DEXA bone density scan is due' });
  });

  it.each([['2025-10'], ['2026-09']])('US-77 AC17: after a raised PSA in %s My health gives no yearly date', (prostateLastDate) => {
    const raised = data({ ...psa, prostateLastDate, prostatePsaValue: 3.4 });
    expect([raised.testDates.psa, raised.testDates.prostate, raised.firstDue]).toEqual([undefined, undefined, undefined]);
    expect(data({ ...psa, prostateLastDate, prostatePsaValue: 2.9 }).testDates.psa).toMatch(/^PSA test · /);
  });

  it('names an overdue DEXA scan', () => {
    expect(data({ dexaScreening: 'dexa_scan', dexaLastDate: '2020-01', dexaResult: 'normal' }, 1950).firstDue)
      .toEqual({ id: 'dexa', text: 'DEXA bone density scan is due' });
  });

  it.each([['elected_not_to', 1971], ['will_screen', 1956]] as const)('omits PSA for %s born in %i', (prostateDiscussion, year) => {
    const rows = data({ ...psa, prostateDiscussion }, year);
    expect(rows.testDates.psa).toBeUndefined();
    expect(rows.firstDue).toBeUndefined();
  });
});

const review = '2026-12-29T12:00:00Z';
describe.each(screenCallers(review, device))('US-73 AC30 / US-17 AC20 $name', ({ draw }) => {
  it('shows the reminder on the DEXA row targeted by the due link', () => {
    const file = createEmptyFile({ deviceId: device, now: review });
    Object.assign(file.profile, { sex: 'female', birthYear: 1955, birthMonth: 1, heightCm: 165 });
    Object.assign(file.screenings, { dexaScreening: 'dexa_scan', dexaLastDate: '2015-06', dexaResult: 'normal' });
    const rows = draw(JSON.stringify(file)).myData;
    expect(rows.firstDue).toEqual({ id: 'dexa', text: 'DEXA bone density scan is due' });
    expect(rows.testDates.dexa).toBe('DEXA bone density scan · Due now');
  });
});
