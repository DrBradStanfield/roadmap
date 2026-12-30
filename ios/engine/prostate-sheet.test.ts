import { expect, it } from 'vitest';
import { screenJson } from './entry';
import { createEmptyFile, createMeasurement } from '../../packages/health-core/src/roadmap-file';
import type { FormSection } from '../../packages/health-core/src/input-form';

const cases = [69, 70, 79, 80, 85].flatMap(age => [false, true].map(saved => ({ age, saved })));
it.each(cases)('US-77 AC48, US-06 AC41: iPhone stop note at $age, saved PSA $saved', ({ age, saved }) => {
  const now = '2026-10-15T08:00:00.000Z';
  const file = createEmptyFile({ deviceId: 'phone', now });
  Object.assign(file.profile, { heightCm: 175, sex: 'male', birthYear: 2026 - age });
  if (age < 80) file.screenings.prostateDiscussion = 'will_screen';
  if (saved) file.measurements = [createMeasurement({ id: 'p', metricType: 'psa', value: 3, recordedAt: now, createdAt: now })];
  const sections: FormSection[] = JSON.parse(screenJson(JSON.stringify(file), now, 'phone')).myData.screenings;
  const group = sections.flatMap(s => s.groups).find(g => g.id === 'prostate')!;
  expect(group.fields.map(f => f.kind)).toEqual(age < 80 ? ['choice', 'measurement'] : ['choice']);
  const beforeStop = age === 69 ? ['PSA testing is an option after an informed discussion with your doctor.'] : [];
  expect(group.notes).toEqual(age < 80 ? beforeStop : ['Routine PSA screening stops at 80, as the American Cancer Society advises, and the plan no longer follows up a raised PSA. If your last PSA was raised, Dr Brad suggests following it up with your doctor.']);
});
