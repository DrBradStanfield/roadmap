// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

function style(file: string) {
  const el = document.createElement('style');
  el.textContent = readFileSync(new URL('../styles/' + file + '.css', import.meta.url), 'utf8');
  document.head.append(el);
  return el;
}

it('US-62 AC70 a store focus shadow stays on controls only', () => {
  document.body.innerHTML = '<div class="health-tool"><dialog open class="mh-sheet"><h3 tabindex="-1" data-initial-focus>Title</h3><button data-initial-focus>Done</button></dialog></div>';
  const theme = document.createElement('style');
  theme.textContent = ':focus { box-shadow: 0 0 4px white }';
  document.head.append(theme);
  style('theme-guards');
  const button = document.querySelector('button')!;
  button.focus();
  expect(getComputedStyle(button).boxShadow).toContain('white');
  const title = document.querySelector('h3')!;
  title.focus();
  expect(getComputedStyle(title).boxShadow).toBe('none');
});

it('US-62 AC71 on phones the panel fills the viewport above the sticky tabs', () => {
  const rules = [...style('base').sheet!.cssRules];
  const phone = rules.find((rule): rule is CSSMediaRule => 'conditionText' in rule && rule.conditionText === '(max-width: 768px)')!;
  const mobile = document.createElement('style');
  mobile.textContent = [...phone.cssRules].map(rule => rule.cssText).join('\n');
  document.head.append(mobile);
  document.body.innerHTML = '<div class="hr-tabpanel"><div class="mh-page md-page-open"><div class="md-page"></div></div></div><div class="hr-tabbar"></div>';
  expect(getComputedStyle(document.querySelector('.hr-tabbar')!).position).toBe('sticky');
  expect(getComputedStyle(document.querySelector('.hr-tabpanel')!).minHeight).toContain('100dvh');
});
