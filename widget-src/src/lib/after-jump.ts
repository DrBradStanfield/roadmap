// The focus moves on by itself after a complete number, so what a person types between two numbers (5'10, "120-80",
// "178 cm 80") lands in the next box. Until that box takes other text or is left, a key that is a separator or a letter
// of the unit just left is dropped. A decimal mark after cm, inches or a top pressure is no separator: "182,5" must not leave a 5, nor "128.67" a 67.
export const AFTER = {
  feet: /^[\s\p{Pd}'"‘’′“”″/:.,feto]$/iu,
  inches: /^[\s\p{Pd}'"‘’“”′″/inches]$/iu,
  cm: /^[\s\p{Pd}/cms]$/iu,
  pressure: /^[\s\p{Pd}/\\|:mhg]$/iu,
  reading: /^[\s\p{Pd}/\\|:.,mhg]$/iu, // "120/80, 118/76"
};

/** What a phone keyboard shows in the box but has not committed yet, and what it still had not when the focus moved on. */
let composed: string | null = null, late: string | null = null;
for (const type of ['input', 'compositionend']) globalThis.document?.addEventListener(type, e => { composed = type === 'input' && (e as InputEvent).isComposing ? (e as InputEvent).data : null; }, true);

// Leaving a box keeps what it shows. A late commit then puts that key into the next box too: a second 5 for one press.
// Any other text, a press of that key or leaving the box ends the wait: a 5 after that is a real one.
globalThis.document?.addEventListener('beforeinput', e => { if (late && e.inputType === 'insertText' && e.data === late) e.preventDefault(); late = null; }, true);
globalThis.document?.addEventListener('keydown', e => {
  if (e.key === late) late = null;
  // Tab pressed to reach the box the focus is already in: "5, Tab, 6" is 5 ft 6, not 5 ft 0. The next Tab leaves.
  if (e.key === 'Tab' && !e.shiftKey && landed && document.activeElement === landed) { e.preventDefault(); landed = null; }
  // Backspace straight after the move takes back the key before it: "4, Backspace" over 5 ft 10 is not 4 ft 0, and "176, Backspace, 8" is 178.
  // A separator typed since goes first: "176, space, Backspace, Backspace, 8" is 178 too.
  if (e.key === 'Backspace' && landed && document.activeElement === landed && landed.selectionEnd! - landed.selectionStart! === landed.value.length) {
    if (passed && !landed.value) passed = passed.slice(0, -1); else { from?.focus(); from?.setSelectionRange(9, 9); }
  }
}, true);

let landed: HTMLInputElement | null = null, from: HTMLInputElement | null = null, passed = '', was = '';
let drops = AFTER.feet;

export function jumpTo(box: HTMLInputElement | null, after: RegExp) {
  const shown = composed;
  if (document.activeElement !== box) from = document.activeElement as HTMLInputElement | null;
  box?.focus();
  box?.select(); // 6'1 typed over 5 ft 10 in replaces the 10.
  [landed, drops, late, passed, was] = [box, after, box && shown, '', box?.value ?? ''];
  box?.addEventListener('blur', () => { landed = late = null; was = ''; }, { once: true });
}

/** The keys left over from the number before, when `text`, all the box now holds, is only one more of them. */
export function leftover(text: string): string {
  if (landed && document.activeElement === landed && drops.test(text)) {
    if (text.trim()) drops = new RegExp(drops.source.replace(']', '.,]'), 'iu'); // The number has ended: "10in.", "178 cm, 80".
    return (passed += text);
  }
  landed = null;
  return '';
}

/** What the box in focus held when the focus moved on to it. */
export const heldBefore = (): string => was;
