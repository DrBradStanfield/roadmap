// The record composition's words (US-77 AC16): server-only. The iPhone app's chat turn reads them; no browser
// build imports this file, so the widget and the Pages chat never ship them (chat-record-server-only.test.ts).
import { LIMIT_CHAT_RULE, MINOR_CHAT_RULE, NO_PLAN_CHAT_RULE, NO_SEX_CHAT_RULE } from './chat-context';

/**
 * The record composition's words for the rules above and the server prompt's lines that say "plan" (US-77 AC16,
 * Brad 2026-12-10): each pair is the sentence every other chat reads and the one the iPhone app's turn reads in its
 * place. `recordWording` swaps them in the server prompt for that turn alone; the Pages chat never reads them.
 */
export const RECORD_PROMPT_SWAPS: ReadonlyArray<readonly [string, string]> = [
  ["**Explain the user's Health Roadmap suggestions** — the clinical guidelines behind each one, how their specific " +
    'numbers relate to thresholds, and what the plan suggests discussing with their doctor.',
  '**Explain the cards in their record**: the guidelines behind each, citing tags and DOIs.'],
  ['report what their roadmap already says: what needs work and their plan, urgent and attention cards first and the ' +
    'info cards in one sentence;',
  "report what their record holds: their values as recorded, and the record's cards (attention cards first) and the " +
    'info cards in one sentence;'],
  ['Take every verdict from the user data block (the cards and `derivedValues`); never judge',
    'The record gives no verdicts, so grade nothing; never judge'],
  ['the roadmap needs height to work out the plan (BMI and waist-to-height ratio)',
    'the record needs height to work out its numbers (BMI and waist-to-height ratio)'],
  ['the plan has no ideal body weight, protein target, calculated eGFR (it needs sex, age and creatinine), HDL ' +
    'verdict or sex-specific screening:',
  'the record has no ideal body weight or protein target, and its screening rows that depend on sex are left out:'],
  ['in `latestValues`, in `derivedValues.eGFR`, or a `measurementHistory` point', 'in `latestValues` or a `measurementHistory` point'],
  ['When no card grades it, the roadmap could not grade it against its cutoff: say so plainly.',
    'The record does not grade values: say it as printed, and leave its meaning to their doctor.'],
  ['Say plainly that the plan is built for adults', 'Say plainly that the record is built for adults'],
  ['a supplement the plan raises', 'a supplement the record raises'],
];

/** `prompt` with the record composition's words in place of each sentence above that it holds (US-77 AC16). */
export function recordWording(prompt: string): string {
  return RECORD_PROMPT_SWAPS.reduce((text, [full, record]) => text.split(full).join(record), prompt);
}
