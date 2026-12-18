/** Card headings in topic order. */
export function planTitles(root: ParentNode = document): string[] {
  return [...root.querySelectorAll('.suggestion-title')].map(el => el.textContent ?? '');
}

/** The plan's BMI, from the weight row's target line ("BMI 27.4", US-62 AC21). */
export function bmiOnRow(root: ParentNode = document): string | undefined {
  const weight = [...root.querySelectorAll('.md-row')].find(r => r.querySelector('.md-row-label')?.textContent === 'Weight');
  return /BMI ([\d.]+)/.exec(weight?.querySelector('.md-row-meta')?.textContent ?? '')?.[1];
}
