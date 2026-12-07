// The router harness's command line (tools/test-chatbot-matching.ts): the flags its setup reads, and the
// check the setup runs on them before the key check and any API call (US-15 AC24d).

/** Read as given or not given. `--thinking-off` is the default, kept as a flag the usage text names. */
export const SWITCH_FLAGS = ['--verbose', '--fixed-handles-only', '--include-pending', '--answer-check', '--estimate', '--effort-low', '--thinking-off'];
/** Read with the word after them. */
export const VALUE_FLAGS = ['--runs', '--variance-threshold', '--concurrency', '--category', '--source', '--answer-check-runs', '--answer-model', '--model', '--index', '--summary-cap'];
/** The value flags refused here when no value follows: the two filters and the index. */
const NEEDS_VALUE = ['--category', '--source', '--index'];

/**
 * Why the harness refuses these words, or null. A word starting `--` must be one of the flags above. Any
 * other word must come right after a value flag. A filter or `--index` must be followed by a word that is
 * not empty and does not start `--` (search_knowledge's "needs a value" rule, plus the empty word).
 */
export function flagError(args: string[]): string | null {
  for (const [i, word] of args.entries()) {
    const next = args[i + 1];
    if (NEEDS_VALUE.includes(word) && (!next || next.startsWith('--'))) return `${word} needs a value`;
    const known = word.startsWith('--') ? SWITCH_FLAGS.includes(word) || VALUE_FLAGS.includes(word) : VALUE_FLAGS.includes(args[i - 1]);
    if (!known) return `Unknown option ${JSON.stringify(word)}. The flags are: ${[...SWITCH_FLAGS, ...VALUE_FLAGS].join(' ')}`;
  }
  return null;
}
