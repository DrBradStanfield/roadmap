/** What a person may still type to end the number before, once the focus has moved on. A decimal mark counts only where
 *  it cannot start a decimal: "182,5" must not leave a 5. */
export const AFTER = {
  feet: /^[\s\p{Pd}'"‘’′“”″/:.,feto]$/iu,
  inches: /^[\s\p{Pd}'"‘’“”′″/inches]$/iu,
  cm: /^[\s\p{Pd}/cms]$/iu,
  pressure: /^[\s\p{Pd}/\\|:mhg]$/iu,
  reading: /^[\s\p{Pd}/\\|:.,mhg]$/iu, // "120/80, 118/76"
};

type Jump =
  | { kind: 'idle' }
  | { kind: 'landed'; drops: RegExp; passed: string };

/** `composing`: the key a phone keyboard shows but has not committed. `late`: that key when the focus moved on.
 *  `held`: what the next box showed then. */
export type State = Jump & { composing: string; late: string; held: string };

export type JumpEvent =
  | { type: 'composed'; key: string }
  | { type: 'jumped'; drops: RegExp; held: string }
  | { type: 'typed'; text: string }
  | { type: 'inserted'; text: string | null }
  | { type: 'key'; key: string }
  | { type: 'tab' }
  | { type: 'backspace'; boxEmpty: boolean }
  | { type: 'left' };

type Effect = 'ignore-key' | 'go-back';

export const IDLE: State = { kind: 'idle', composing: '', late: '', held: '' };

const idle = ({ composing, late, held }: State): State => ({ kind: 'idle', composing, late, held });

export function transition(state: State, event: JumpEvent): [State, Effect?] {
  switch (event.type) {
    case 'composed':
      return [{ ...state, composing: event.key }];
    case 'jumped':
      return [{ kind: 'landed', drops: event.drops, passed: '', composing: state.composing, late: state.composing, held: event.held }];
    case 'left':
      return [{ ...IDLE, composing: state.composing }];
    case 'inserted':
      return [{ ...state, late: '' }, state.late && event.text === state.late ? 'ignore-key' : undefined];
    case 'key':
      return [event.key === state.late ? { ...state, late: '' } : state];
    case 'tab':
      return state.kind === 'landed' ? [idle(state), 'ignore-key'] : [state];
    case 'backspace':
      if (state.kind === 'idle') return [state];
      return event.boxEmpty && state.passed ? [{ ...state, passed: state.passed.slice(0, -1) }] : [state, 'go-back'];
    case 'typed':
      if (state.kind === 'idle' || !state.drops.test(event.text)) return [idle(state)];
      return [{ ...state, passed: state.passed + event.text, drops: event.text.trim() ? withDecimalMarks(state.drops) : state.drops }];
  }
}

/** After a unit or a separator the number has ended: "10in.", "178 cm, 80". */
const withDecimalMarks = (drops: RegExp) => new RegExp(drops.source.replace(']', '.,]'), 'iu');

let state: State = IDLE;
let next: HTMLInputElement | null = null, previous: HTMLInputElement | null = null;

function send(event: JumpEvent): Effect | undefined {
  const [after, effect] = transition(state, event);
  state = after;
  return effect;
}

const inNext = () => !!next && document.activeElement === next;

if (typeof document !== 'undefined') {
  document.addEventListener('input', (e) => {
    const { isComposing, data } = e as InputEvent;
    send({ type: 'composed', key: isComposing ? data ?? '' : '' });
  }, true);
  document.addEventListener('compositionend', () => send({ type: 'composed', key: '' }), true);
  // A phone keyboard can commit its last key after the focus has moved, into the wrong box.
  document.addEventListener('beforeinput', (e) => {
    if (send({ type: 'inserted', text: e.inputType === 'insertText' ? e.data : null })) e.preventDefault();
  }, true);
  document.addEventListener('keydown', (e) => {
    send({ type: 'key', key: e.key });
    if (!next || !inNext()) return;
    if (e.key === 'Tab' && !e.shiftKey && send({ type: 'tab' })) e.preventDefault();
    const allSelected = next.selectionEnd! - next.selectionStart! === next.value.length;
    if (e.key === 'Backspace' && allSelected && send({ type: 'backspace', boxEmpty: !next.value })) {
      previous?.focus();
      previous?.setSelectionRange(9, 9);
    }
  }, true);
}

/** Moves the focus to the next number's box. Its text is selected, so typing replaces it. */
export function jumpTo(box: HTMLInputElement | null, drops: RegExp) {
  if (!box) return;
  const composing = state.composing;
  if (document.activeElement !== box) previous = document.activeElement as HTMLInputElement | null;
  box.focus();
  box.select();
  next = box;
  send({ type: 'composed', key: composing });
  send({ type: 'jumped', drops, held: box.value });
  box.addEventListener('blur', () => send({ type: 'left' }), { once: true });
}

/** The keys left over from the number before, when `text`, all the box now holds, is only one more of them. */
export function leftover(text: string): string {
  if (!inNext()) return '';
  send({ type: 'typed', text });
  return state.kind === 'landed' ? state.passed : '';
}

/** What the next box held when the focus moved to it. */
export const heldBefore = (): string => state.held;
