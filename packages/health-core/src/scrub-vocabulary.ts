
import { CATALOG_UNITS, LAB_CATALOG, metricNameWords } from './lab-catalog';

export const REDACTED = '[Filtered]';

// Keys are compared lowercase.
export const SENSITIVE_EXACT_KEYS: ReadonlySet<string> = new Set([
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
  // The metric type reveals what someone tracks.
  'metrictype', 'metric_type',
  'idealbodyweight', 'ideal_body_weight',
  'proteintarget', 'protein_target',
  'bmi',
  'waisttoheightratio', 'waist_to_height_ratio',
  'nonhdlcholesterol', 'non_hdl_cholesterol',
  'egfr',
  // A bound and comparator can carry a lab result printed as a limit.
  'labegfr', 'labegfrlimit', 'limits', 'limit', 'bound', 'comparator',
  'drugname', 'drug_name',
  'dosevalue', 'dose_value',
  'doseunit', 'dose_unit',
  'firstname', 'first_name',
  'lastname', 'last_name',
  'email',
  'birthyear', 'birth_year',
  'birthmonth', 'birth_month',
  'sex', 'gender',
  'dob', 'dateofbirth', 'date_of_birth', 'birthdate',
  'patientname', 'patient_name',
  'shopify_customer_id', 'customerid',
  'userid', 'user_id',
  // Patient identifiers from a lab report or import.
  'nhi', 'mrn',
  // Generic fields can hold the number or text of a lab result.
  'value', 'values', 'result', 'results',
  'title', 'note', 'notes', 'summary',
  'displayvalue', 'display_value',
  'valuesi', 'value_si',
  'contentmarkdown', 'content_markdown',
  // Omit `name`: the SDK uses it for OS and runtime in `contexts`.
  'metric', 'metricname', 'metric_name', 'printedname',
  'referencelow', 'reference_low', 'referencehigh', 'reference_high',
  'unrecognized', 'question', 'extractedtext', 'content_md', 'document_type',
  'recordedat', 'recorded_at', 'documentdate', 'document_date',
  'classification', 'supplementname', 'supplement_name', 'metadata',
  'reportdate', 'report_date', 'collectedon', 'collected_on',
  'existingvalue', 'documenttype', 'documentcontent',
  'prostatepsavalue', 'prostate_psa_value',
  'lungpackyears', 'lung_pack_years',
]);

export const SENSITIVE_SUBSTRINGS = [
  'password', 'secret', 'credential',
  'token', 'auth', 'bearer', 'apikey', 'api_key',
  // A cookie can carry a session. The SDK copies cookies into span data by name.
  'cookie',
  // A filename can name a patient and a clinical document.
  'filename', 'sourcefilename',
  'screening', 'followup',
  'medication', 'statin', 'ezetimibe', 'pcsk9', 'glp1', 'sglt2', 'metformin',
];

// Key-based redaction cannot see a health value written in a sentence.

const caselessUnique = (units: string[]): string[] =>
  units.filter((unit, i) => units.findIndex((u) => u.toLowerCase() === unit.toLowerCase()) === i);

export const SCRUB_UNITS: readonly string[] = caselessUnique([
  // Letter-only aliases like "ratio" and "fraction" are English words.
  ...CATALOG_UNITS,
  ...LAB_CATALOG.flatMap((entry) => [...(entry.unitAliases ?? []), ...Object.keys(entry.conversions ?? {})])
    .filter((spelling) => !/^[a-z]+$/i.test(spelling)),
  'mm Hg', 'micromol/L', 'lb',
  // "metformin 500mg" is a health value with no metric name in it.
  'mcg', 'µg', 'mg', 'g', 'IU', 'mL', 'ml', 'units',
  // Inches use INCH_UNIT so "5 in the morning" is not treated as a height.
  '"',
]);

export const EXTRA_METRIC_NAMES: readonly string[] = ['blood pressure', 'apo b', 'lp(a)', 'a1c', 'bp', 'bmi', 'height', 'vit'];

export const SCRUB_METRIC_WORDS: readonly string[] = [...new Set([
  // Short words like "mg" and "na" can be a unit or a word.
  ...metricNameWords(3),
  // Even a short whole name can identify a test ("Na 140").
  // Keep the digit in the name and scrub the value ("Free T4 15").
  ...LAB_CATALOG.flatMap((entry) => [entry.key, entry.label, ...entry.aliases]).map((name) => name.toLowerCase()),
  ...EXTRA_METRIC_NAMES,
])];

const NUMBER = '\\d+(?:[.,]\\d+)?(?:/\\d+(?:[.,]\\d+)?)?';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Longest pattern first so "Units/L" wins over the dose word "units".
const alternation = (words: readonly string[], pattern = escapeRe) =>
  words.map(pattern).sort((a, b) => b.length - a.length).join('|');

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
    (part) => String(NORMALISER_SPELLINGS[part.startsWith('×') ? '×10' : part]));

const INCH_UNIT = '(?:in(?=\\s*(?:[^A-Za-z0-9\\s]|$))|")';
const PLAIN_UNITS = SCRUB_UNITS.filter(u => u !== 'in' && u !== '"');
const TIGHT_UNIT_PATTERN = alternation(PLAIN_UNITS, unitPattern);
export const SCRUB_UNIT_PATTERN = TIGHT_UNIT_PATTERN.replace(/\//g, '\\s{0,3}/\\s{0,3}');

// Bound email parts to keep matching linear. A lookbehind can miss an adjacent address.
export const EMAIL_SOURCE = String.raw`[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}`;
export const EMAIL_RE = new RegExp(EMAIL_SOURCE, 'g');
export const UNIT_VALUE_RE = new RegExp(
  `\\b${NUMBER}\\s*(?:(?:${TIGHT_UNIT_PATTERN})(?![A-Za-z])|${INCH_UNIT})`, 'gi');
// Run last, and keep the unit: its last word can be the name of the next number ("mg / g creatinine 40").
export const SPACED_UNIT_VALUE_RE = new RegExp(`\\b(${NUMBER})(\\s*(?:${SCRUB_UNIT_PATTERN})(?![A-Za-z]))`, 'gi');
// A name after the unit can have taken the unit's own digits ("4.2 x10^[value] / L WBC").
const TAKEN_UNIT_PATTERN = SCRUB_UNIT_PATTERN.replace(/10(?=\\s)|\\d\+|\[3³\]/g, (digits) => `(?:${digits}|\\[value\\])`);
export const TAKEN_UNIT_VALUE_RE = new RegExp(`\\b(${NUMBER})(\\s*(?:${TAKEN_UNIT_PATTERN})(?![A-Za-z]))`, 'gi');
// Digits straight after a name can be its value ("ldl140").
// The 1 in "A1c" must never mask the value in "Hb A1c 7.2".
const METRIC_NAME = `(?<![a-z0-9])(?:${alternation(SCRUB_METRIC_WORDS)})(?![a-z])`;
// Stop at the next name so "Ferritin pending, B12 300" leaves 300 to B12.
const NAME_GAP = `(?:(?!${METRIC_NAME})[^\\d\\n]){0,20}?`;
export const METRIC_THEN_VALUE_RE = new RegExp(
  `(?<![a-z0-9])(${alternation(SCRUB_METRIC_WORDS)})(?![a-z])(${NAME_GAP})(?!(?<=[a-z])\\d+(?:[.,]\\d+)?[a-z]|${METRIC_NAME})((?<=[a-z]-?)${NUMBER}(?:[ \\t:=]+|${NAME_GAP})(?!${METRIC_NAME})${NUMBER}|${NUMBER})`, 'gi');
// \b misses the edges of "Lp(a)" and "γ-GT". Start at the head of a digit run to keep it linear.
export const VALUE_THEN_METRIC_RE = new RegExp(
  `(?<!\\d)(${NUMBER})([^\\d\\n]{0,20}?)(?:(?<![a-z0-9])|(?![a-z0-9]))(${alternation(SCRUB_METRIC_WORDS)})(?:(?<![a-z0-9])|(?![a-z0-9]))`, 'gi');

const VALUE = '\\[value\\]';
const NUMBER_END = '(?![\\da-z]|[.,]\\d)';
const DIGIT_LED = SCRUB_METRIC_WORDS.filter((w) => /^\d/.test(w)).flatMap((w) => [w, w.replace(/ [\s\S]*$/, '')]);
const DIGIT_NAMES = `(?:${alternation([...new Set(DIGIT_LED.filter((w) => /[a-z]/.test(w)))])})(?![a-z])`;
const NOT_NAME_DIGITS = `(?<!(?<![a-z0-9])(?:${alternation(SCRUB_METRIC_WORDS.filter((w) => /\d$/.test(w)))}))`;
// A gap must not consume a "[value]" already written.
const GAP = `(?:(?!${VALUE})\\D)`;
const LINE_GAP = `(?:(?!${VALUE})[^\\d\\n])`;
const NAME_BREAK_VALUE_RE = new RegExp(
  `(?<![a-z0-9])(${alternation(SCRUB_METRIC_WORDS)})(?![a-z])(?=${GAP}{0,20}\\d)(${LINE_GAP}*\\n${GAP}*?)(?<![a-z])(?!${DIGIT_NAMES})(${NUMBER})${NUMBER_END}`, 'gi');
const VALUE_BREAK_NAME_RE = new RegExp(
  `(?<![\\da-z.,])(?!${DIGIT_NAMES})(${NUMBER})(${LINE_GAP}{0,20}\\n${GAP}{0,20}?)(?<=\\d[^\\d]{1,20})(?:(?<![a-z0-9])|(?![a-z0-9]))(${alternation(SCRUB_METRIC_WORDS)})(?:(?<![a-z0-9])|(?![a-z0-9]))`, 'gi');
// Leave a following "[value]" available to start the next pair ("120 / [value] / 80").
const PLAIN = '\\d+(?:[.,]\\d+)?';
const PAIR_JOIN = '(?:[ \\t]{1,3}/[ \\t]{0,3}|/[ \\t]{1,3}|[ \\t]{1,3}over[ \\t]{1,3})';
const PAIR_PARTS_RE = new RegExp(
  `${VALUE}${PAIR_JOIN}(?!${DIGIT_NAMES})${PLAIN}${NUMBER_END}|(?<![\\da-z.,-])${PLAIN}(?:-${PLAIN})?${NOT_NAME_DIGITS}(?=${PAIR_JOIN}${VALUE})`, 'gi');
// Never shorten text. The hooks drop strings over 200 characters in `extra` after scrubbing.
export const asValue = (number: string): string => '[value]'.repeat(Math.ceil(number.length / 7));
// The optional third item is a character the pattern cannot match without.
export const FINAL_PASSES: ReadonlyArray<readonly [RegExp, (taken: string, ...parts: string[]) => string, string?]> = [
  [NAME_BREAK_VALUE_RE, (_, name, gap, number) => name + gap + asValue(number), '\n'],
  [VALUE_BREAK_NAME_RE, (_, number, gap, name) => asValue(number) + gap + name, '\n'],
  [PAIR_PARTS_RE, (taken) => taken.replace(/\d+(?:[.,]\d+)?/g, asValue), '['],
  [SPACED_UNIT_VALUE_RE, (_, number, unit) => asValue(number) + unit, '/'],
];

export function feedbackVocabulary(
  definitions: Record<string, { canonical: string; label: { si: string; conventional: string } }>,
  foldLpa: (text: string) => string,
) {
  const recordUnits = Object.values(definitions);
  const unitPattern = alternation(PLAIN_UNITS.filter(unit => recordUnits.some(
    ({ canonical, label }) => unit === canonical || unit === label.si || unit === label.conventional,
  )));

  // Keep decimals together. Read names and reports the same way.
  const split = (text: string): string[] => text.match(/[a-z0-9]+(?:[.,]\d+)?/g) ?? [];
  const tokenize = (text: string) => split(foldLpa(text));
  const extra = EXTRA_METRIC_NAMES.map(tokenize);
  const words = new Set([...metricNameWords(2), ...extra.filter(name => name.length === 1).flat()]);
  const names = LAB_CATALOG.flatMap(entry => [entry.label, ...entry.aliases]).map(foldLpa);
  const phrases = [...new Set(names)].map(split).concat(extra).filter(name => name.length > 1);
  return { unitPattern, words, phrases, tokenize };
}
