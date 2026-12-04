// Bone density's DEXA questions, one section of the form, drawn from its health-core descriptor (planForms'
// screeningForm, which the iPhone engine draws too): its title, intro, and its questions in the order, words and
// options the descriptor holds, which also decides which show (US-30 AC16). This file adds only how each is drawn.
import { screeningField, type ScreeningDraw } from './form-kit';
import type { Placement } from './MyHealth';
import { Fragment } from 'react';
import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import type { FormSection } from '@roadmap/health-core/input-form';

interface BoneDensityProps extends ScreeningDraw {
  place: Placement;
  screenings: ApiScreening[];
  /** The section from HealthTool's forms (health-core planForms). */
  section: FormSection;
}

// Drawn by My health only when the forms hold the section, so it draws no empty Screening topic (US-62 AC17).
export function BoneDensity({ place, screenings, section, ...draw }: BoneDensityProps) {
  const scr = screeningsToInputs(screenings);

  return (
    <div className="section-card">
    <section className="health-section screening-cascade">
      <h4 className="mh-group-label">{section.title}</h4>
      <p className="health-section-desc">{section.intro}</p>
      {section.groups.map((group) => (
        <div key={group.id} className="screening-group">
          {/* A suggestion sits in the group's first question, under its select. */}
          {group.fields.map((field, i) => <Fragment key={'key' in field ? field.key : field.metric}>
            {screeningField(field, scr, draw, { after: i === 0 && place.in(group.id) })}
          </Fragment>)}
        </div>
      ))}
    </section>
    </div>
  );
}
