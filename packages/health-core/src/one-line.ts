// An uploaded PDF can carry terminal control codes. The record must never drive the terminal.
export function printable(text: string): string {
  return text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '');
}

// Pass record text through here before interpolation. Newlines could forge a line
// that reads as the tool's own in a terminal or a model's context.
export function oneLine(text: string): string {
  return printable(text).replace(/[\n\u2028\u2029]+/g, ' ');
}
