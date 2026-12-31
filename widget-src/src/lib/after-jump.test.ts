// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { AFTER, heldBefore, IDLE, type JumpEvent, jumpTo, leftover, type State, transition } from './after-jump';

it('US-02 AC4c keeps the inches for undo until blur and catches a phone commit even when focus ends composition', () => {
  const feet = document.createElement('input'), inches = document.createElement('input');
  document.body.append(feet, inches);
  try {
    feet.focus();
    inches.value = '10';
    feet.dispatchEvent(new InputEvent('input', { isComposing: true, data: '5' }));
    feet.onblur = () => feet.dispatchEvent(new CompositionEvent('compositionend'));
    jumpTo(inches, AFTER.feet);
    expect(document.activeElement).toBe(inches);
    expect([inches.selectionStart, inches.selectionEnd]).toEqual([0, 2]);
    const commit = () => inches.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '5', cancelable: true }));
    expect(commit()).toBe(false);
    expect(commit()).toBe(true);
    expect(leftover('6')).toBe('');
    expect(heldBefore()).toBe('10');
    inches.blur();
    expect(heldBefore()).toBe('');
  } finally {
    feet.remove();
    inches.remove();
  }
});

type Step = [event: JumpEvent, kind: State['kind'], passed: string, effect?: 'ignore-key' | 'go-back'];
const land = (drops: RegExp, held = ''): Step => [{ type: 'jumped', drops, held }, 'landed', ''];
const accept = (text: string): Step => [{ type: 'typed', text }, 'idle', ''];
const drop = (text: string, passed: string): Step => [{ type: 'typed', text }, 'landed', passed];
const phone: Step = [{ type: 'composed', key: '5' }, 'idle', ''];
const commit: Step = [{ type: 'inserted', text: '5' }, 'landed', ''];

const cases: [string, ...Step[]][] = [
  ['5, Tab, 6 keeps focus on inches', land(AFTER.feet), [{ type: 'tab' }, 'idle', '', 'ignore-key'], accept('6')],
  ['only the first Tab stays', land(AFTER.feet), [{ type: 'tab' }, 'idle', '', 'ignore-key'], [{ type: 'tab' }, 'idle', '']],
  ['4, Backspace returns to feet over selected inches', land(AFTER.feet, '10'), [{ type: 'backspace', boxEmpty: false }, 'landed', '', 'go-back']],
  ['176, space, Backspace, Backspace, 8 removes the space first, then edits height',
    land(AFTER.cm), drop(' ', ' '), [{ type: 'backspace', boxEmpty: true }, 'landed', ''], [{ type: 'backspace', boxEmpty: true }, 'landed', '', 'go-back'], [{ type: 'left' }, 'idle', ''], accept('8')],
  ['10in. drops the full unit including its period', land(AFTER.inches), drop('i', 'i'), drop('n', 'in'), drop('.', 'in.')],
  ['178 cm, 80 drops the unit and comma before the weight',
    land(AFTER.cm), drop(' ', ' '), drop('c', ' c'), drop('m', ' cm'), drop(',', ' cm,'), drop(' ', ' cm, '), accept('8'), accept('80')],
  ['a late phone commit is blocked once', phone, land(AFTER.feet), [{ type: 'inserted', text: '5' }, 'landed', '', 'ignore-key'], commit],
  ['a real second 5 is accepted', phone, land(AFTER.feet), [{ type: 'key', key: '5' }, 'landed', ''], commit],
  ['other input ends the wait for a phone commit', phone, land(AFTER.feet), [{ type: 'inserted', text: '6' }, 'landed', ''], commit],
  ['182,5 keeps the decimal comma', land(AFTER.cm), accept(','), accept(',5')],
  ['space alone does not make a decimal mark disposable', land(AFTER.inches), drop(' ', ' '), accept('.')],
  ['128.67 keeps the decimal point', land(AFTER.pressure), accept('.')],
  ['120/80, 118/76 allows a comma between readings', land(AFTER.reading), drop(',', ','), drop(' ', ', '), accept('1')],
];

it.each(cases)('US-02 AC4c %s', (_, ...steps) => {
  let state: State = IDLE;
  for (const [event, kind, passed, effect] of steps) {
    const [next, action] = transition(state, event);
    expect([next.kind, next.kind === 'landed' ? next.passed : '', action]).toEqual([kind, passed, effect]);
    state = next;
  }
});
