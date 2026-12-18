// Test support: My health around InputPanel alone (US-62 phase 5), with an empty
// plan, for the suites that test the form. Imported by tests only.
import { buildRecordScreen } from '@roadmap/health-core/record-screen';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { subjectKey } from '../lib/my-data-rows';
import { withForms } from './panel-forms';
import type { PlanView } from '../components/ResultsPanel';
import { MyHealth, type FormSlots, type MyHealthProps } from '../components/MyHealth';

export const NO_PLAN: PlanView = {
  planned: false,
  evidence: { opened: new Set(), toggle: () => {} },
  supplementsRef: { current: null },
  pdf: null,
  foot: null,
  attention: false,
  report: null,
};

/** InputPanel's `children`: My health with an empty plan; `page` overrides any of its props (Settings open, say). */
export function myHealth(page: Partial<Omit<MyHealthProps, 'form'>> = {}) {
  const now = new Date().toISOString();
  const screen = buildRecordScreen(createEmptyFile({ deviceId: 'fixture', now }), now, {}, {
    idOf: subjectKey, documentShelf: () => ({ scans: [], others: [] }), products: null,
  });
  return {
    children: (form: FormSlots) => (
      <MyHealth form={form} plan={NO_PLAN} screen={screen} tiles={[]} series={{ whtr: [], egfr: [] }}
                settingsOpen={false} onSettingsClose={() => {}} onDelete={() => {}} {...page}/>
    ),
  };
}

export const MY_HEALTH_PROPS = myHealth();

/** Mount each sheet's actual controls together for field-level tests. */
export function fieldProps<P extends object>(props: P) {
  const sections = withForms(props).forms.screenings;
  const host = 'children' in props ? props.children as (form: FormSlots) => React.ReactNode : undefined;
  return { ...props, children: (form: FormSlots) => <>{host?.(form)}{sections.map(section =>
    <div key={section.id} data-section={section.id}>{form.screening(section)}</div>
  )}</> };
}
