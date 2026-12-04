// A medicine section of the form, drawn from its health-core descriptor (planForms' medicationForm, which the
// iPhone engine draws too): its title, intro, and its questions in the order, words and options the descriptor
// holds, which also decides which steps show (US-30 AC15). This file adds only how each question is drawn.
import { Fragment } from 'react';
import { fieldChoice, type ChoiceField } from './form-kit';
import type { Placement } from './MyHealth';
import type { FormGroup, FormSection } from '@roadmap/health-core/input-form';
import type { MedicationInputs } from '@roadmap/health-core/types';
import { medicationsToInputs, type ApiMedication } from '@roadmap/health-core/mappings';

interface MedicationSectionProps {
  place: Placement;
  /** Sends one medication answer's writes, in order (health-core's rules). */
  writeMedication: (meds: MedicationInputs, cascadeMode: boolean, field: string, value: string) => void;
  medications: ApiMedication[];
  /** Whether the plan runs this section's cascade (health-core's lipidCascadeOn or weightCascadeOn, US-06 AC5). */
  cascade: boolean;
  /** The section from HealthTool's forms (health-core planForms). */
  section: FormSection;
}

/** A drug picked with its dose beside it, under the drug's one label. */
const DOSED = new Set(['statin', 'glp1', 'sglt2i']);
/** Cholesterol steps whose hint sits above their question. */
const HINT_ABOVE = new Set(['ezetimibe', 'pcsk9i', 'bempedoic_acid']);
/** A one-select question's id (a dosed drug's selects are `<drug>-name` and `<drug>-dose`). */
const selectId = (key: string) => key.replace(/_/g, '-');
const hintOf = (field: ChoiceField) => field.hint && <p className="med-step-hint">{field.hint}</p>;

// Drawn by My health only when the forms hold the section, so it draws no empty topic (US-62 AC17).
export function MedicationSection({ place, writeMedication, medications, cascade, section }: MedicationSectionProps) {
  const medInputs = medicationsToInputs(medications);
  const choice = (field: ChoiceField) => fieldChoice(field, (value) => writeMedication(medInputs, cascade, field.key, value));

  /** One group's question. A cascade's later steps animate in (US-06 AC7). */
  const question = (group: FormGroup, step: boolean) => {
    const fields = group.fields.filter((f): f is ChoiceField => f.kind === 'choice');
    const [field, dose] = fields;
    const placed = place.on(...fields.map((f) => f.key));
    if (DOSED.has(group.id)) {
      const drawn = (
        <div className="health-field">
          <label htmlFor={`${group.id}-name`} id={`${group.id}-label`}>{field.label}</label>
          {/* The dose select is named by this label and the fixed word "dose" (US-06 AC7a) */}
          <span hidden id={`${group.id}-dose-word`}>dose</span>
          {hintOf(field)}
          <div className="statin-selection-row">
            <select id={`${group.id}-name`} {...choice(field)}/>
            {dose && <select id={`${group.id}-dose`} aria-labelledby={`${group.id}-label ${group.id}-dose-word`} {...choice(dose)}/>}
          </div>
          {placed}
        </div>
      );
      return step ? <div className="med-step-enter">{drawn}</div> : drawn;
    }
    const above = step && HINT_ABOVE.has(group.id);
    const escalation = step && group.id.endsWith('_escalation');
    const drawn = (
      <div className={escalation ? 'health-field med-step-enter' : 'health-field'}>
        <label htmlFor={selectId(field.key)}>{field.label}</label>
        {!above && hintOf(field)}
        <select id={selectId(field.key)} {...choice(field)}/>
        {placed}
      </div>
    );
    return !step || escalation ? drawn : <div className="med-step-enter">{above && hintOf(field)}{drawn}</div>;
  };

  return (
    <div className="section-card">
      <section className={cascade ? 'health-section medication-cascade' : 'health-section'}>
        <h4 className="mh-group-label">{section.title}</h4>
        <p className="health-section-desc">{section.intro}</p>
        {section.groups.map((group, i) => <Fragment key={group.id}>{question(group, cascade && i > 0)}</Fragment>)}
      </section>
    </div>
  );
}
