/**
 * Text out of the record, made safe to print: a name lifted off an uploaded PDF
 * can carry terminal control codes (cursor moves, screen clears, BEL), and the
 * record is data — it must never drive the terminal. Newlines survive.
 * Its own file so a writer can use it without the plan engine; plan.ts re-exports it.
 */
export function printable(text: string): string {
  return text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '');
}

/**
 * Anything lifted out of the record — a test name, a unit, a row id — goes
 * through here before it is interpolated. `printable` strips the control codes
 * an uploaded PDF can carry; the newlines it leaves would otherwise forge a
 * whole line that reads as the tool's own, so they go too. The CLI needs this
 * for a terminal and the MCP tools need it for a model's context (US-32).
 */
export function oneLine(text: string): string {
  return printable(text).replace(/[\n\u2028\u2029]+/g, ' ');
}
