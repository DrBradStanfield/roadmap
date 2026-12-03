/**
 * US-62 AC44 (lead W1-5): the plan basis (screening age, weight-medicine trigger,
 * lipid marker) is built once, by `planBasisOf`, and both clients read it: the web's
 * HealthTool.tsx and the iPhone engine's my-data-forms.ts. The expected values were
 * written on main by the web's and the engine's own compositions, before the move.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computePlan } from './plan';
import { createEmptyFile, createMeasurement } from './roadmap-file';
import { planBasisOf, type PlanBasis } from './plan-basis';
import type { HealthInputs } from './types';

const NOW = new Date('2026-06-01T12:00:00.000Z');

interface Record { profile: Partial<HealthInputs>; rows: Array<[string, number]> }

const RECORDS: { [name: string]: Record } = {
  'adult, ApoB, weight and HbA1c': { profile: { sex: 'male', heightCm: 175, birthYear: 1970, birthMonth: 1 }, rows: [['weight', 100], ['apob', 1.3], ['ldl', 3.5], ['hba1c', 45]] },
  'adult, total and HDL only': { profile: { sex: 'female', heightCm: 165, birthYear: 1965, birthMonth: 9 }, rows: [['total_cholesterol', 6.5], ['hdl', 1.2], ['weight', 60]] },
  'adult, LDL only, no sex': { profile: { heightCm: 170, birthYear: 1980, birthMonth: 6 }, rows: [['ldl', 4.2]] },
  'birth month boundary': { profile: { sex: 'female', heightCm: 160, birthYear: 2001, birthMonth: 6 }, rows: [['weight', 70]] },
  'known minor': { profile: { sex: 'male', heightCm: 160, birthYear: 2012, birthMonth: 3 }, rows: [['weight', 90], ['apob', 1.5]] },
  'no birth year': { profile: { sex: 'male', heightCm: 180 }, rows: [['weight', 120], ['ldl', 5]] },
};

function planFor({ profile, rows }: Record) {
  const file = createEmptyFile({ deviceId: 'plan_basis', now: NOW.toISOString() });
  Object.assign(file.profile, profile);
  file.measurements = rows.map(([metricType, value], i) => createMeasurement({
    id: `m${i}`, metricType, value, recordedAt: '2026-05-01T00:00:00.000Z', createdAt: '2026-05-01T00:00:00.000Z',
  }));
  return computePlan(file, NOW);
}

// The web passes its validated inputs, results and instant (HealthTool.tsx); the engine the plan's
// inputs, results and generatedAt (my-data-forms.ts basisOf), reading the age, trigger and marker.
const webBasis = (plan: ReturnType<typeof computePlan>) => planBasisOf(plan.inputs as HealthInputs, plan.results, NOW);
function engineBasis(plan: ReturnType<typeof computePlan>) {
  const planBasis = planBasisOf(plan.inputs as HealthInputs, plan.results, new Date(plan.generatedAt));
  return { age: planBasis.screeningAge, lipidMarker: planBasis.lipidMarker, weightMedTrigger: planBasis.weightMedTrigger };
}

const basisParts = ({ screeningAge: age, weightMedTrigger, lipidMarker }: PlanBasis) => ({ age, weightMedTrigger, lipidMarker });

describe('US-62 AC44: one plan basis for the web and the engine', () => {
  it('gives what main gave for each record, the same on both clients', () => {
    const results = Object.fromEntries(Object.entries(RECORDS).map(([name, record]) => {
      const plan = planFor(record);
      const web = webBasis(plan);
      expect(web).toMatchObject(plan.results); // the web's basis carries the plan's results
      const engine = engineBasis(plan);
      expect(engine).toEqual(basisParts(web));
      return [name, engine];
    }));
    expect(results).toMatchInlineSnapshot(`
      {
        "adult, ApoB, weight and HbA1c": {
          "age": 56,
          "lipidMarker": {
            "elevated": true,
            "kind": "apoB",
            "label": "ApoB",
            "target": 0.5,
            "value": 1.3,
          },
          "weightMedTrigger": {
            "on": true,
            "reasons": [
              "an HbA1c in the prediabetes range",
              "elevated ApoB",
            ],
          },
        },
        "adult, LDL only, no sex": {
          "age": 46,
          "lipidMarker": {
            "elevated": true,
            "kind": "ldl",
            "label": "LDL-c",
            "target": 1.4,
            "value": 4.2,
          },
          "weightMedTrigger": {
            "on": false,
            "reasons": [],
          },
        },
        "adult, total and HDL only": {
          "age": 60,
          "lipidMarker": {
            "elevated": true,
            "kind": "nonHdl",
            "label": "non-HDL cholesterol",
            "target": 1.6,
            "value": 5.3,
          },
          "weightMedTrigger": {
            "on": false,
            "reasons": [],
          },
        },
        "birth month boundary": {
          "age": 25,
          "lipidMarker": null,
          "weightMedTrigger": {
            "on": false,
            "reasons": [],
          },
        },
        "known minor": {
          "age": 14,
          "lipidMarker": null,
          "weightMedTrigger": {
            "on": false,
            "reasons": [],
          },
        },
        "no birth year": {
          "age": undefined,
          "lipidMarker": null,
          "weightMedTrigger": {
            "on": false,
            "reasons": [],
          },
        },
      }
    `);
  });

  it('both clients call planBasisOf and compose no basis of their own', () => {
    for (const file of ['../../../widget-src/src/components/HealthTool.tsx', '../../../ios/engine/my-data-forms.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).toMatch(/planBasisOf\(/);
      expect(source, file).not.toMatch(/lipidMarkerFor|weightMedicationTrigger|medicinesShown|screeningAge\(/);
    }
  });
});
