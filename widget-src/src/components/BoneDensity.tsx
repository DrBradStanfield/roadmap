// Bone density's DEXA questions, one section of the form, drawn from its health-core descriptor (recordScreeningForms'
// screeningForm, which the iPhone engine draws too): its title, intro, and its questions in the order, words and
// options the descriptor holds, which also decides which show (US-30 AC16). This file adds only how each is drawn.
import { screeningField, type ScreeningDraw } from './form-kit';
import { Fragment } from 'react';
import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import type { FormSection } from '@roadmap/health-core/input-form';

interface BoneDensityProps extends ScreeningDraw {
  screenings: ApiScreening[];
  /** The section from HealthTool's forms (health-core recordScreeningForms). */
  section: FormSection;
}

// Drawn by My health only when the forms hold the section, so it draws no empty Screening topic (US-62 AC17).
export function BoneDensity({ screenings, section, ...draw }: BoneDensityProps) {
  const scr = screeningsToInputs(screenings);

  return (
    <div className="section-card">
    <section className="health-section">
      {section.groups.map((group) => (
        <div key={group.id} className="screening-group">
          {group.fields.map((field) => <Fragment key={'key' in field ? field.key : field.metric}>
            {screeningField(field, scr, draw)}
          </Fragment>)}
        </div>
      ))}
    </section>
    </div>
  );
}
