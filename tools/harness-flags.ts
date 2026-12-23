export const SWITCH_FLAGS = ['--verbose', '--fixed-handles-only', '--include-pending', '--answer-check', '--estimate', '--effort-low', '--thinking-off'];
export const VALUE_FLAGS = ['--runs', '--variance-threshold', '--concurrency', '--category', '--source', '--answer-check-runs', '--answer-model', '--model', '--index', '--summary-cap'];
const NEEDS_VALUE = ['--category', '--source', '--index'];

// Check flags before the key check and any API call.
export function flagError(args: string[]): string | null {
  for (const [i, word] of args.entries()) {
    const next = args[i + 1];
    if (NEEDS_VALUE.includes(word) && (!next || next.startsWith('--'))) return `${word} needs a value`;
    const known = word.startsWith('--') ? SWITCH_FLAGS.includes(word) || VALUE_FLAGS.includes(word) : VALUE_FLAGS.includes(args[i - 1]);
    if (!known) return `Unknown option ${JSON.stringify(word)}. The flags are: ${[...SWITCH_FLAGS, ...VALUE_FLAGS].join(' ')}`;
  }
  return null;
}
