import { describe, expect, it } from 'vitest';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { readView } from '../../../ios/engine/my-data';
import { applyFormEdit } from '../../../ios/engine/my-data-forms';
import { formsOf } from '../../../packages/health-core/src/record-forms';
import { NOW, RECORDS } from './plan-records.fixture';
interface Answer { cascade: boolean | null; writes: string[] }
const write = (key: string, drug: string, dose: number | null, unit: string | null) => `${key}=${drug}${dose === null ? '' : ` ${dose}${unit ?? ''}`}`;
function engineAnswers(file: RoadmapFile): Record<string, Answer> {
  const view = readView(JSON.stringify(file), NOW, 'test-device');
  const forms = formsOf(view, NOW);
  const out: Record<string, Answer> = {};
  const rowText = (m: RoadmapFile['medications'][number]) => write(m.medicationKey, m.drugName, m.doseValue ?? null, m.doseUnit ?? null);
  const before = new Set(view.medications.map(rowText));
  for (const field of forms.medications.flatMap((s) => s.groups.flatMap((g) => g.fields))) {
    if (field.kind !== 'choice') continue;
    for (const option of field.options) {
      if (option.disabled || option.value === field.value) continue;
      const outcome = applyFormEdit(view, { kind: 'medicationField', field: field.key, value: option.value }, NOW);
      out[`${field.key}=${option.value}`] = outcome.ok
        ? { cascade: null, writes: outcome.file.medications.map(rowText).filter((w) => !before.has(w)) }
        : { cascade: null, writes: [`refused: ${outcome.reason}`] };
    }
  }
  return out;
}

// US-77 AC11: the iPhone's record form asks every medicine class of every person, whatever the record's values,
// and an answer writes that class's own row and nothing of another class (no cascade).
const RECORD_CLASSES = ['statin', 'ezetimibe', 'bempedoic_acid', 'pcsk9i', 'glp1', 'sglt2i'];
describe('the medicine answers on the iPhone: every class for every person, one row per answer (US-77 AC11)', () => {
  it.each(Object.keys(RECORDS))('%s', (name) => {
    const file = RECORDS[name]();
    const answers = engineAnswers(file);
    const fields = new Set(Object.keys(answers).map((k) => k.split('=')[0]));
    // Each class's question, and a dose question for a class with a drug recorded.
    const classOf = (field: string) => RECORD_CLASSES.find((c) => field === c || field.startsWith(`${c}_`));
    expect(RECORD_CLASSES.filter((c) => fields.has(c))).toEqual(RECORD_CLASSES);
    for (const [key, answer] of Object.entries(answers)) {
      const cls = classOf(key.split('=')[0]);
      expect(cls, key).toBeDefined();
      expect(answer.cascade, key).toBeNull();
      // Its own class's row, and the reset of that class's step-up answer the form's rule clears with it (AC1).
      for (const w of answer.writes) expect(w.startsWith(`${cls}=`) || w.startsWith(`${cls}_escalation=`), `${key}: ${w}`).toBe(true);
      expect(answer.writes.filter((w) => w.startsWith(`${cls}=`)).length, key).toBeLessThanOrEqual(1);
    }
  });
});
