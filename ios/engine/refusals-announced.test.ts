// US-25 AC81: each red Text(name) in the iPhone app is given to VoiceOver by its own screen, apart from the files in NOT_YET.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from '../../tests/source-code.mjs';

const app = join(__dirname, '../HealthRoadmap');
const RED = /Text\([\w.]+\)(?:\s*\.\w+\([^()]*\))*?\s*\.foregroundStyle\(\.red\)/g;
/** What each screen announces, one for each of its red lines. */
const ANNOUNCED: Record<string, string[]> = {
  'AppleHealthDays/HealthDaysRow.swift': ['problem'],
  'MyData/MoveTestSheet.swift': ['model.failure'],
  'MyData/RecordScreeningTestView.swift': ['entry?.message'],
  'MyData/SupplementSheet.swift': ['state.message', 'state.message'],
  ...Object.fromEntries(['FeetInchesSheet', 'FormFieldRow', 'MedicationsSection'].map((name) => [`MyData/${name}.swift`, ['state.message']])),
  'MyData/BloodPressureSheet.swift': ['focus == nil ? state.message : message'],
  'MyData/ValueEntrySheet.swift': ['focused && !state.busy ? message : state.message'],
  'Onboarding/OnboardingPage.swift': ['message'],
};
/** Limits of AC81. Not seen at all: red words written another way, and a file that posts its own announcement (ProviderMedicineSection, US-78). */
const NOT_YET = ['Health/AppleHealthSection.swift', 'Chat/ChatEdits.swift', 'Chat/ChatView.swift'];

it('each red Text(name) outside NOT_YET is announced', () => {
  const screens = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.swift') && !NOT_YET.includes(file))
    .map((file) => [file, readCode(join(app, file)) as string] as const).filter(([, code]) => code.match(RED) && !code.includes('AccessibilityNotification.Announcement('));
  expect(Object.fromEntries(screens.map(([file, code]) => [file, code.match(RED)?.length]))).toEqual(Object.fromEntries(Object.entries(ANNOUNCED).map(([file, words]) => [file, words.length])));
  const announced = (file: string) => (readCode(join(app, file)) as string).split('\n').map((line) => /^\.announces\((.*)\)$/.exec(line.trim())?.[1] ?? '');
  for (const [file, words] of Object.entries(ANNOUNCED)) expect(announced(file).filter((line) => words.includes(line)).sort(), file).toEqual([...words].sort());
});
