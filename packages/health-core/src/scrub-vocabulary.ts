/**
 * The word lists and regex vocabulary both Sentry scrubbers share: the
 * browser's (sentry-scrub.ts) and the server's (sentry-scrub-server.ts).
 *
 * Its only DIRECT import is ./lab-catalog (which pulls in its own graph:
 * mappings, units and more). That keeps one place to swap in step 2 (PR 2),
 * where an esbuild plugin replaces this module with generated literal lists,
 * so the generated server file does not carry the catalogue's graph (audit
 * A2-6/A3-1). A test holds the direct-import list to that.
 */

import { CATALOG_UNITS, LAB_CATALOG, metricNameWords } from './lab-catalog';

export const REDACTED = '[Filtered]';

/**
 * Exact-match sensitive keys (compared lowercase).
 * Covers both camelCase (widget/API) and snake_case (database) variants.
 */
export const SENSITIVE_EXACT_KEYS: ReadonlySet<string> = new Set([
  // Health measurements
  'weightkg', 'weight_kg', 'weight',
  'waistcm', 'waist_cm', 'waist',
  'heightcm', 'height_cm', 'height',
  'hba1c',
  'ldlc', 'ldl_c', 'ldl',
  'totalcholesterol', 'total_cholesterol',
  'hdlc', 'hdl_c', 'hdl',
  'triglycerides',
  'apob', 'apo_b',
  'creatinine',
  'psa',
  'lpa',
  'systolicbp', 'systolic_bp',
  'diastolicbp', 'diastolic_bp',
  // Metric type identifier (reveals what someone tracks)
  'metrictype', 'metric_type',
  // Calculated results
  'idealbodyweight', 'ideal_body_weight',
  'proteintarget', 'protein_target',
  'bmi',
  'waisttoheightratio', 'waist_to_height_ratio',
  'nonhdlcholesterol', 'non_hdl_cholesterol',
  'egfr',
  // A lab result printed as a limit (US-12 AC20): its bound, its code, and the plan's limits.
  'labegfr', 'labegfrlimit', 'limits', 'limit', 'bound', 'comparator',
  // Medications
  'drugname', 'drug_name',
  'dosevalue', 'dose_value',
  'doseunit', 'dose_unit',
  // Demographics
  'firstname', 'first_name',
  'lastname', 'last_name',
  'email',
  'birthyear', 'birth_year',
  'birthmonth', 'birth_month',
  'sex', 'gender',
  'dob', 'dateofbirth', 'date_of_birth', 'birthdate',
  'patientname', 'patient_name',
  // Identifiers
  'shopify_customer_id', 'customerid',
  'userid', 'user_id',
  // Patient identifiers a lab report or an import carries
  'nhi', 'mrn',
  // Generic carriers: whatever a row, a lab result or an extraction is called,
  // this is the field its number or its text sits in.
  'value', 'values', 'result', 'results',
  'title', 'note', 'notes', 'summary',
  'displayvalue', 'display_value',
  'valuesi', 'value_si',
  'contentmarkdown', 'content_markdown',
  // An extracted row or document, field by field (US-09 AC7c). `metric` is
  // the health-specific name of `metricType`. `name` is NOT here: the SDK
  // names the OS and runtime by it in `contexts`.
  'metric', 'metricname', 'metric_name', 'printedname',
  'referencelow', 'reference_low', 'referencehigh', 'reference_high',
  'unrecognized', 'question', 'extractedtext', 'content_md', 'document_type',
  'recordedat', 'recorded_at', 'documentdate', 'document_date',
  'classification', 'supplementname', 'supplement_name', 'metadata',
  'reportdate', 'report_date', 'collectedon', 'collected_on',
  'existingvalue', 'documenttype', 'documentcontent',
  // Screening-specific
  'prostatepsavalue', 'prostate_psa_value',
  'lungpackyears', 'lung_pack_years',
]);

/**
 * If a key contains any of these substrings (lowercase), scrub it.
 * Catches compound fields like "colorectal_last_date", "statinDrug", etc.
 */
export const SENSITIVE_SUBSTRINGS = [
  'password', 'secret', 'credential',
  // Every credential family, by the word it is named after: `token` covers
  // unsubscribe_token, refreshToken and access_token in one rule.
  'token', 'auth', 'bearer', 'apikey', 'api_key',
  // A cookie is a session: the SDK copies each one into span data by name.
  'cookie',
  // A clinical document is named by its file: "Brad Stanfield lipids Mar 2026.pdf".
  'filename', 'sourcefilename',
  'screening', 'followup',
  'medication', 'statin', 'ezetimibe', 'pcsk9', 'glp1', 'sglt2', 'metformin',
];

// ---------------------------------------------------------------------------
// Free-text scrub (added 2026-09-10 after a ChatGPT audit of the server hook)
// ---------------------------------------------------------------------------
// Key-based redaction cannot see a value written in a sentence: "My LDL is 3.2
// mmol/L" survived in `exception.values[].value`, in an `extra.message` string
// and in console breadcrumbs. These rules run over every free-text field of an
// event, on top of the key scrub. Stack frames, filenames and error class names
// are never touched.
//
// The vocabularies are READ OFF the catalogue here, so a test added tomorrow
// scrubs a report about it. instrument-scrub.mjs cannot import anything — it
// loads before the bundle, outside any workspace resolution — so it carries
// the same lists as literals, and `instrument-scrub-parity.test.ts` compares
// the two arrays and prints the literal to paste when the catalogue moves.

/** The first spelling of each unit, whatever its case (the scrub ignores case). */
const caselessUnique = (units: string[]): string[] =>
  units.filter((unit, i) => units.findIndex((u) => u.toLowerCase() === unit.toLowerCase()) === i);

/**
 * Unit spellings that make a bare number a health value: every unit the record
 * prints or the catalogue accepts, plus the ASCII and dose spellings a sentence
 * uses ("metformin 500mg").
 */
export const SCRUB_UNITS: readonly string[] = caselessUnique([
  // Every unit the record can print, read off UNIT_DEFS and the lab catalogue,
  // then every spelling the catalogue reads as one (US-09 AC7e). An alias that
  // is only letters ("ratio", "fraction") is English first, so it is left out.
  // The other spellings normalizeLabUnit folds into these are matched by
  // unitPattern below.
  ...CATALOG_UNITS,
  ...LAB_CATALOG.flatMap((entry) => [...(entry.unitAliases ?? []), ...Object.keys(entry.conversions ?? {})])
    .filter((spelling) => !/^[a-z]+$/i.test(spelling)),
  // Spellings no catalogue list holds.
  'mm Hg', 'micromol/L', 'lb',
  // Dose units — "metformin 500mg" is a health value with no metric name in it.
  'mcg', 'µg', 'mg', 'g', 'IU', 'mL', 'ml', 'units',
  // Inches: matched by a stricter rule (see INCH_UNIT) — "5 in the morning"
  // is English, not a height.
  '"',
]);

/**
 * What no name in either list spells: the phrases a person writes, and the
 * metrics that live in the calculator rather than the catalogue. "vit" is the
 * typed short form of vitamin ("Vit D 45", US-09 AC7g). The feedback guard
 * reads the same list (US-32 AC9a).
 */
export const EXTRA_METRIC_NAMES: readonly string[] = ['blood pressure', 'apo b', 'lp(a)', 'a1c', 'bp', 'bmi', 'height', 'vit'];

/** Metric and lab names that make an adjacent number a health value. */
export const SCRUB_METRIC_WORDS: readonly string[] = [...new Set([
  // Every word a metric or catalogued test is known by. 3 is the floor for a
  // word split out of a name: "mg" and "na" are a unit and a word long before
  // they are magnesium and sodium.
  ...metricNameWords(3),
  // Every name a catalogued test is known by, whole: a whole name is that test
  // however short ("Na 140", "Ca 2.4"), and a name ending in a digit keeps the
  // digit while the value goes ("IGF 1 200", "Free T4 15").
  ...LAB_CATALOG.flatMap((entry) => [entry.key, entry.label, ...entry.aliases]).map((name) => name.toLowerCase()),
  ...EXTRA_METRIC_NAMES,
])];

/** A number, or a blood-pressure pair ("140/90"). */
const NUMBER = '\\d+(?:[.,]\\d+)?(?:/\\d+(?:[.,]\\d+)?)?';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Longest pattern first so "mmol/L" wins over "mol", "ldl cholesterol" over
 *  "ldl", and "Units/L" (a U/L) over the dose word "units". */
const alternation = (words: readonly string[], pattern = escapeRe) =>
  words.map(pattern).sort((a, b) => b.length - a.length).join('|');

/**
 * Every spelling normalizeLabUnit (lab-catalog.ts) folds into a part of a
 * listed unit, as regex (US-09 AC7e): any cell-count exponent ("10^9", "x 10e9",
 * "x10(3)", "10³"), a micro written u, μ or mc, a microlitre written uL, mcL,
 * mm3 or cmm, a squared metre written m2 or m^2, gm/dL, and Unit(s) for U.
 */
const NORMALISER_SPELLINGS: Record<string, string> = {
  '×10': '(?:[x×]\\s*)?10\\s*(?:(?:e|\\^|\\*{1,2})\\s*\\d+|(?:\\^|\\*{1,2})?\\(\\s*\\d+\\s*\\)|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)',
  '/µl': '/(?:(?:[µμu]|mc)l|mm[3³]|cmm|cumm|cu[ .]mm|c\\.mm)',
  'µ': '(?:[µμu]|mc)',
  'm²': 'm(?:²|\\^?2)',
  u: '(?:u|units?)',
  g: 'gm?',
};
const unitPattern = (unit: string) => escapeRe(unit.toLowerCase())
  .replace(/×10[⁰¹²³⁴⁵⁶⁷⁸⁹]+|\/µl|µ|m²|^u(?=\/)|^g(?=\/dl)/g,
    (part) => NORMALISER_SPELLINGS[part.startsWith('×') ? '×10' : part]);

/** Inches only at the end of a phrase — never "in" leading a word. */
const INCH_UNIT = '(?:in(?=\\s*(?:[^A-Za-z0-9\\s]|$))|")';
const PLAIN_UNITS = SCRUB_UNITS.filter(u => u !== 'in' && u !== '"');
/** Every listed unit in every spelling the normaliser folds into it, as one
 *  regex alternation (the chat-question archive check uses it too, US-15 AC44a). */
export const SCRUB_UNIT_PATTERN = alternation(PLAIN_UNITS, unitPattern);

// Bounded parts keep it linear on a long run; a lookbehind would refuse the
// second of two adjacent addresses (US-09 AC7f). The feedback guard builds its
// own regex from this source, so both read one rule (US-32 AC58).
export const EMAIL_SOURCE = String.raw`[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}`;
export const EMAIL_RE = new RegExp(EMAIL_SOURCE, 'g');
export const UNIT_VALUE_RE = new RegExp(
  `\\b${NUMBER}\\s*(?:(?:${SCRUB_UNIT_PATTERN})(?![A-Za-z])|${INCH_UNIT})`, 'gi');
// A name starts where no letter or digit runs into it ("γ-GT" starts with no
// word character, so not a word boundary) and ends where no letter does: digits straight
// after a name are its value ("ldl140"), never part of it. A number inside a
// word, with a letter on both sides (the 1 of "A1c"), is never the value, so
// "Hb" cannot take it in "Hb A1c 7.2"; "a1c" scrubs the 7.2 itself.
// A name is never a value (US-09 AC7g): the gap stops where another name
// starts, so "Ferritin pending, B12 300" leaves the 300 to "B12". And a number
// glued to a letter with another number after it, across the same gap a name
// takes ("T4 15", "T4 <15", "CA-125, 30"), ends a name the list does not hold,
// so the number after it goes too.
const METRIC_NAME = `(?<![a-z0-9])(?:${alternation(SCRUB_METRIC_WORDS)})(?![a-z])`;
/** What may stand between a name and its value: up to 20 characters, no digit, no other name. */
const NAME_GAP = `(?:(?!${METRIC_NAME})[^\\d\\n]){0,20}?`;
export const METRIC_THEN_VALUE_RE = new RegExp(
  `(?<![a-z0-9])(${alternation(SCRUB_METRIC_WORDS)})(?![a-z])(${NAME_GAP})(?!(?<=[a-z])\\d+(?:[.,]\\d+)?[a-z]|${METRIC_NAME})((?<=[a-z]-?)${NUMBER}(?:[ \\t:=]+|${NAME_GAP})(?!${METRIC_NAME})${NUMBER}|${NUMBER})`, 'gi');
// Name edges, not \b: "Lp(a)" ends and "γ-GT" starts with no word character,
// so \b never matched there. A name starts where no letter or digit runs into
// it, or at its own first character when that is a symbol ("xγ-GT"), and ends
// the same way ("lp(a)s"), so nothing \b scrubbed is lost. A value starts at
// the head of its digit run, never inside it: same matches, linear on a long
// run (US-09 AC7f).
export const VALUE_THEN_METRIC_RE = new RegExp(
  `(?<!\\d)(${NUMBER})([^\\d\\n]{0,20}?)(?:(?<![a-z0-9])|(?![a-z0-9]))(${alternation(SCRUB_METRIC_WORDS)})(?:(?<![a-z0-9])|(?![a-z0-9]))`, 'gi');

// The last scrub's passes (US-09 AC7m), run on what the rules above wrote; they only
// turn more digits into "[value]". A "[value]" already written is one value here.
const VALUE = '\\[value\\]';
/** A number ends where no digit, letter or decimal follows ("7f3e" is an id). */
const NUMBER_END = '(?![\\da-z]|[.,]\\d)';
/** A name that starts with digits ("25(oh)d"), or such a name's first word ("25-OH"): never read as a value. */
const DIGIT_LED = SCRUB_METRIC_WORDS.filter((w) => /^\d/.test(w)).flatMap((w) => [w, w.split(' ')[0]]);
const DIGIT_NAMES = `(?:${alternation([...new Set(DIGIT_LED.filter((w) => /[a-z]/.test(w)))])})(?![a-z])`;
/** Digits that are not the end of a name such as "IGF 1". */
const NOT_NAME_DIGITS = `(?<!(?<![a-z0-9])(?:${alternation(SCRUB_METRIC_WORDS.filter((w) => /\d$/.test(w)))}))`;
/** A character of a line-break gap: no digit, and not the start of a "[value]"
 *  already written. Any other bracket may sit in it ("LDL [mmol/L]\n3.2"). */
const GAP = `(?:(?!${VALUE})\\D)`;
const LINE_GAP = `(?:(?!${VALUE})[^\\d\\n])`;
/** A name, a line break, then its value ("LDL\n3.2"): up to 20 characters between. */
const NAME_BREAK_VALUE_RE = new RegExp(
  `(?<![a-z0-9])(${alternation(SCRUB_METRIC_WORDS)})(?![a-z])(?=${GAP}{0,20}\\d)(${LINE_GAP}*\\n${GAP}*?)(?<![a-z])(?!${DIGIT_NAMES})(${NUMBER})${NUMBER_END}`, 'gi');
/** A value, a line break, then its name ("3.2\nLDL"): up to 20 characters between. */
const VALUE_BREAK_NAME_RE = new RegExp(
  `(?<![\\da-z.,])(?!${DIGIT_NAMES})(${NUMBER})(${LINE_GAP}{0,20}\\n${GAP}{0,20}?)(?<=\\d[^\\d]{1,20})(?:(?<![a-z0-9])|(?![a-z0-9]))(${alternation(SCRUB_METRIC_WORDS)})(?:(?<![a-z0-9])|(?![a-z0-9]))`, 'gi');
/** The other number of a pair joined by " / " or "over" when one side is already
 *  a value ("[value] / 90", "140 over [value]"), or a range there ("120-140 / [value]").
 *  A glued "140/90" is one number above. The "[value]" after a number is only looked
 *  at, so it can still start the next pair ("120 / [value] / 80"). */
const PLAIN = '\\d+(?:[.,]\\d+)?';
const PAIR_JOIN = '(?:[ \\t]{1,3}/[ \\t]{0,3}|/[ \\t]{1,3}|[ \\t]{1,3}over[ \\t]{1,3})';
const PAIR_PARTS_RE = new RegExp(
  `${VALUE}${PAIR_JOIN}(?!${DIGIT_NAMES})${PLAIN}${NUMBER_END}|(?<![\\da-z.,-])${PLAIN}(?:-${PLAIN})?${NOT_NAME_DIGITS}(?=${PAIR_JOIN}${VALUE})`, 'gi');
/** What a pass writes for a number: "[value]", repeated until it is at least as long
 *  as the number, and it keeps the rest of what it read, so text never gets shorter
 *  (the hooks drop an `extra` string over 200 characters after the scrub). */
const asValue = (number: string): string => '[value]'.repeat(Math.ceil(number.length / 7));
/** The passes in order, each with what it writes and the character it cannot
 *  match without (skipped without it, so no compile). */
export const FINAL_PASSES: ReadonlyArray<readonly [RegExp, (taken: string, ...parts: string[]) => string, string?]> = [
  [NAME_BREAK_VALUE_RE, (_, name, gap, number) => name + gap + asValue(number), '\n'],
  [VALUE_BREAK_NAME_RE, (_, number, gap, name) => asValue(number) + gap + name, '\n'],
  [PAIR_PARTS_RE, (taken) => taken.replace(/\d+(?:[.,]\d+)?/g, asValue), '['],
];

// Only feedback needs this view. The generated server scrub reads the lists above.
export function feedbackVocabulary(
  definitions: Record<string, { canonical: string; label: { si: string; conventional: string } }>,
  foldLpa: (text: string) => string,
) {
  // Feedback checks printed record units first. The scrub checks doses and aliases later.
  const recordUnits = Object.values(definitions);
  const unitPattern = alternation(PLAIN_UNITS.filter(unit => recordUnits.some(
    ({ canonical, label }) => unit === canonical || unit === label.si || unit === label.conventional,
  )));

  // Keep decimals together. Read names and reports the same way (US-32 AC9a).
  const split = (text: string): string[] => text.match(/[a-z0-9]+(?:[.,]\d+)?/g) ?? [];
  const tokenize = (text: string) => split(foldLpa(text));
  const extra = EXTRA_METRIC_NAMES.map(tokenize);
  const words = new Set([...metricNameWords(2), ...extra.filter(name => name.length === 1).flat()]);
  // Only labels and aliases form phrases. Catalogue keys still contribute single words.
  const names = LAB_CATALOG.flatMap(entry => [entry.label, ...entry.aliases]).map(foldLpa);
  const phrases = [...new Set(names)].map(split).concat(extra).filter(name => name.length > 1);
  return { unitPattern, words, phrases, tokenize };
}
