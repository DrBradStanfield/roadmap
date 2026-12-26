/** US-78 AC6a, US-80 AC27: the printed days of the imported medicines, the same text from a kept formatter. */
import { afterEach, expect, it, vi } from 'vitest';
import { shortDay } from './chart-days';
import { importHealthRecordMedications } from './health-records-medications';
import { sample } from './medication-provider.fixtures';
import { createEmptyFile } from './roadmap-file';

const NOW = '2026-12-20T00:00:00Z';
const LANGUAGES = [undefined, 'en-GB', 'en-US', 'de-DE', 'ja-JP', 'ar-EG', 'fa-IR', 'th-TH'];
const ZONES = ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
const zone = process.env.TZ;

afterEach(() => {
  vi.restoreAllMocks();
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
});

function days() {
  const list = ['0001-01-01', '1582-10-04', '1582-10-15', '9999-12-31', '2024-02-29', '2026-02-31', '2026-13-01', '2026-00-00'];
  for (let day = Date.UTC(1900, 0, 1); day < Date.UTC(2101, 0, 1); day += 499 * 86_400_000) list.push(new Date(day).toISOString().slice(0, 10));
  return list;
}

it.each(ZONES)('prints each day as the date itself does, in every language listed (%s)', async (timeZone) => {
  process.env.TZ = timeZone;
  vi.resetModules(); // So the formatters are made in this zone.
  const { monthYearOfDay, shortDay } = await import('./chart-days');
  for (const day of days()) for (const language of LANGUAGES) {
    const date = new Date(`${day}T00:00:00Z`);
    expect([day, language, shortDay(day, language), monthYearOfDay(day, language)]).toEqual([day, language,
      date.toLocaleDateString(language, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
      date.toLocaleDateString(language, { month: 'short', year: 'numeric', timeZone: 'UTC' })]);
  }
});

it('refuses a language that is not one, each time it is asked', () => {
  for (const language of ['', 'not a language']) for (let i = 0; i < 2; i++) expect(() => shortDay('2026-01-01', language)).toThrow(RangeError);
});

it('asks for the reader\'s own language each time when none is named', () => {
  const asked = vi.spyOn(Date.prototype, 'toLocaleDateString');
  for (let i = 0; i < 2; i++) shortDay('2026-01-01');
  expect(asked.mock.calls.map(([language]) => language)).toEqual([undefined, undefined]);
});

it('makes one formatter for each kind of date in a list of 200 medicines, and none the next time', async () => {
  const orders = Array.from({ length: 200 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 11, 1 - i)).toISOString().slice(0, 10);
    return sample('Fictional medicine 10 mg', { id: `fiction-${i}`, authoredOn: i % 2 ? day : day.slice(0, 7), dispenseRequest: { validityPeriod: { start: day, end: day } } });
  });
  const { file } = importHealthRecordMedications(createEmptyFile({ deviceId: 'test', now: NOW }), orders, { now: NOW });
  vi.resetModules();
  const { medicationList } = await import('./health-records-medications');
  const { potassiumRaisingMedicineRecorded } = await import('./potassium-medicines');
  const Real = Intl.DateTimeFormat;
  const made = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (...asked) { return new Real(...asked); });
  const slow = vi.spyOn(Date.prototype, 'toLocaleDateString');
  const list = medicationList(file, NOW);
  expect([...list.current, ...list.past].flat()).toHaveLength(200);
  expect([made.mock.calls.length, slow.mock.calls.length]).toEqual([2, 0]);
  medicationList(file, NOW);
  potassiumRaisingMedicineRecorded(file, NOW);
  expect([made.mock.calls.length, slow.mock.calls.length]).toEqual([2, 0]);
});
