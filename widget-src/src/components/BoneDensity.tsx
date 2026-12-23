import { screeningField, type ScreeningDraw } from './form-kit';
import { Fragment } from 'react';
import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import type { FormSection } from '@roadmap/health-core/input-form';

interface BoneDensityProps extends ScreeningDraw {
  screenings: ApiScreening[];
  /** The bone-density section from recordScreeningForms. */
  section: FormSection;
}

// Draw only when the forms hold the section to avoid an empty Screening topic.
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
