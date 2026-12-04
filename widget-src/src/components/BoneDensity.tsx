// Bone density's DEXA questions, one section of the form, drawn from its health-core descriptor (planForms'
// screeningForm, which the iPhone engine draws too): its title, intro, and its questions in the order, words and
// options the descriptor holds, which also decides which show (US-30 AC16). This file adds only how each is drawn.
import { fieldChoice, selectId } from './form-kit';
import type { Placement } from './MyHealth';
import { Fragment, type ReactNode } from 'react';
import type { ScreeningInputs } from '@roadmap/health-core/types';
import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import type { FormField, FormGroup, FormSection } from '@roadmap/health-core/input-form';

interface BoneDensityProps {
  place: Placement;
  screenings: ApiScreening[];
  /** The section from HealthTool's forms (health-core planForms). */
  section: FormSection;
  /** Sends one screening answer and the clears it implies. */
  writeScreening: (scr: ScreeningInputs, key: string, value: string) => void;
  /** A screening's month and year pickers. */
  renderScreeningDateInput: (scr: ScreeningInputs, key: string, label: string, options?: { futureOnly?: boolean; min?: string }) => ReactNode;
}

// Drawn by My health only when the forms hold the section, so it draws no empty Screening topic (US-62 AC17).
export function BoneDensity({ place, screenings, section, writeScreening, renderScreeningDateInput }: BoneDensityProps) {
  const scr = screeningsToInputs(screenings);

  /** One question; a suggestion sits in the group's first, under its select. */
  const question = (group: FormGroup, field: FormField, i: number) => {
    if (field.kind === 'month') return renderScreeningDateInput(scr, field.key, field.label, { futureOnly: field.when === 'future', min: field.min });
    if (field.kind !== 'choice') return null;
    return (
      <div className="health-field">
        <label htmlFor={selectId(field.key)}>{field.label}</label>
        <select id={selectId(field.key)} {...fieldChoice(field, (value) => writeScreening(scr, field.key, value))}/>
        {i === 0 && place.in(group.id)}
      </div>
    );
  };

  return (
    <div className="section-card">
    <section className="health-section screening-cascade">
      <h4 className="mh-group-label">{section.title}</h4>
      <p className="health-section-desc">{section.intro}</p>
      {section.groups.map((group) => (
        <div key={group.id} className="screening-group">
          {group.fields.map((field, i) => <Fragment key={'key' in field ? field.key : field.metric}>{question(group, field, i)}</Fragment>)}
        </div>
      ))}
    </section>
    </div>
  );
}
