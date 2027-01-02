import { readStoolTest } from './stool-test';
import type { StoolTest } from './lab-extraction-parse';
import type { DocumentFix } from './upload-choices';
import { fileScreeningRows } from './file-inputs';
import { SCREENING_LABELS, screeningForm, screeningMonths, selectOf, type FormOption } from './input-form';
import { cmpStr, clockOf, cmpClock } from './record-time';
import { fillFields, mergeFields, stampFields } from './merge-fields';
import { validDay } from './record-edits';
import { screeningDate, screeningsToInputs } from './screening-inputs';
import { localDay } from './merge';
import type { RoadmapFile } from './roadmap-file';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule } from './reminder-schedule';
import { AGREED_NOT_HAVING, chainKeys, opensFollowup, readScreening, ruleOf, SCREENING_RULES, type ScreeningRule } from './screening-rules';
import { setScreening } from './state-edits';
import { longDate } from './upload-text';
import { followupCardDue, getScreeningNextDueDate } from './followup-due';
import { isScreeningEligible } from './types';
import { SCREENING_KEYS } from './upsert-schemas';

const LAST_DATE_KEYS: ReadonlySet<string> = new Set(SCREENING_KEYS.filter((k) => k.endsWith('_last_date')));

/** `letters`: a phone app that draws a letter's box. The web always draws it. */
export interface ScreeningPerson { age?: number | undefined; sex?: 'male' | 'female' | undefined; letters?: boolean }

/** `date` null disables the box until the user picks a document date. `result` is '' until answered, and null where the box asks none and gives its date alone. */
export interface ScreeningBox { type: string; key: string; date: string | null; ticked: boolean; scan: unknown; result: string | null; hint: string; disabled?: boolean }

const FIT = Symbol('FIT');
const normalStepText = 'If it is a newer screening test and the result was normal, enter its date and result in the screening questions.';
const newerAbnormal = 'If it is a newer test and the result was abnormal, talk to your doctor.';
const positiveFit = 'This FIT was positive. If you have not followed it up yet, talk to your doctor.';

export const SCREENING_BOX_TEXT = {
  lead: 'Update ',
  laterDocument: 'The document date must be later than your saved screening date.',
  tail: (date: string | null): string => ` screening date${date ? ` to ${longDate(date) ?? date}` : ' (pick the document date first)'}`,
  noResult: (inForm: boolean): string => `Without a result, this date is not updated.${inForm ? ' You can add both later in the screening questions.' : ''}`,
  dateOnly: 'Only this date is updated. Your stored result and follow-up answers stay as they are. If this is a newer test and the result was abnormal, talk to your doctor.',
  askedAgain: 'Only this date is updated. Your stored result stays as it is. Your answer "Not having it" was for the date stored before, so it no longer counts. If this is a newer test and the result was abnormal, talk to your doctor.',
  notTaken: (inForm: boolean, normalStep: boolean): string => `This letter does not change your screening answers.${inForm ? ' If it is the report from your follow-up, update the follow-up questions.' : ''}${normalStep ? ' ' + normalStepText : ''} ${newerAbnormal}`,
} as const;

// A month alone may date a screening. The letter's day is still the person's to pick.
export function letterDate(raw: string | null | undefined, now: string): { day: string | null; month: string | null } {
  const day = validDay(raw, { now });
  return { day, month: !day && raw && /^\d{4}-\d{2}$/.test(raw) && validDay(`${raw}-01`, { now }) ? raw : null };
}

/** Build from the upload state alone, never from the record, so the card, box and Save stay aligned. */
export interface LetterStart { title: string; day: string | null; month: string | null }
export const letterStart = (doc: { title: string; documentDate?: string | null }, now: string): LetterStart =>
  ({ title: doc.title, ...letterDate(doc.documentDate, now) });

export function screeningTypeShown(metadata: Record<string, unknown> | null | undefined, person: ScreeningPerson): string | null {
  const type = metadata?.screeningType;
  return typeof type === 'string' && LAST_DATE_KEYS.has(`${type}_last_date`) && isScreeningEligible(type, person.age, person.sex) ? type : null;
}

// Dr Brad's rules. The tests the reader can name, the stored answers that mean the same test, and the method a letter sets.
// A CT sets none: the reader cannot tell a low-dose CT from an ordinary one.
const NAMED_TESTS: Partial<Record<string, { scan: string; stored: readonly string[]; sets?: string }>> = {
  colorectal: { scan: 'colonoscopy', stored: ['colonoscopy_10yr'], sets: 'colonoscopy_10yr' },
  breast: { scan: 'mammogram', stored: ['annual', 'biennial'], sets: 'annual' },
  lung: { scan: 'ct', stored: ['annual_ldct'] }, dexa: { scan: 'dexa', stored: ['dexa_scan'], sets: 'dexa_scan' },
};

// A letter that names no test may be one the reader has no word for (FIT, HPV, Pap), never one it can name.
function sameTest(r: ScreeningRule, scan: unknown, stored: string): boolean {
  const named = NAMED_TESTS[r.id];
  if (named && scan === named.scan) return named.stored.includes(stored);
  return (typeof scan !== 'string' || scan === 'other') && !named?.stored.includes(stored) && stored !== r.notStarted && r.choice.options.some((o) => o.value === stored);
}

// Compare as text across time zones. A month alone counts as its first day.
const asDay = (date: unknown): string | null => {
  const m = typeof date === 'string' ? /^(\d{4}-\d{2})(-\d{2})?$/.exec(date) : null;
  return m ? `${m[1]}${m[2] ?? '-01'}` : null;
};
// Dr Brad's rule for uploads allows only later dates, up to today by the page's own check. A stored date the plan ignores counts as absent.
// The person can still set an earlier date by hand.
const movesForward = (file: RoadmapFile, key: string, date: string, now: string): boolean => {
  const day = validDay(asDay(date), { now });
  const held = asDay(screeningDate(answerIn(file, key), new Date(now)));
  return day !== null && (held === null || day > held);
};

const answerIn = (file: RoadmapFile, key: string | undefined): string => fileScreeningRows(file.screenings, file.screeningHistory).find((r) => r.screeningKey === key)?.value ?? '';

// Use the card's due month even when reminders differ. Check hidden completions too, except those
// before the test. Without a month use the method alone. Colorectal follows the report's interval.
function nextTestDone(file: RoadmapFile, r: ScreeningRule, date: string | null, now: string): boolean {
  const [method, result, status, done] = [r.choice.key, ...chainKeys(r)].map((key) => readScreening(file.screenings, key));
  const completed = done === undefined ? undefined : screeningDate(done);
  if (r.followupInterval || status !== 'completed' || !date || (completed ?? '9').slice(0, 7) < (screeningDate(answerIn(file, r.dateKey!)) ?? '').slice(0, 7)) return false;
  const at = new Date(now);
  const reminder = computeReminderSchedule({ ...file, reminderPreferences: [] }, at).find((i) => i.category === r.reminder?.category);
  const s = screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), at);
  const after = followupCardDue(r.id, method, result, status, completed, s)
    ?? getScreeningNextDueDate(screeningDate(answerIn(file, r.dateKey!)), method);
  // The follow-up's own report is not the next screening, even when that is already due.
  return !!reminder && !!after && date.slice(0, 7) >= localDay(after).slice(0, 7) && date.slice(0, 7) > (completed ?? '').slice(0, 7);
}

// While a completed follow-up has no month, a letter that is not abnormal could be that follow-up's own report, so it changes nothing.
function onlyAbnormal(file: RoadmapFile, r: ScreeningRule): boolean {
  const [result, status, done] = chainKeys(r).map((key) => readScreening(file.screenings, key));
  return !!r.newAbnormalRestarts && !r.followupInterval && opensFollowup(r, result) && status === 'completed' && (done === undefined || !screeningDate(done));
}

// An undated abnormal test needs only a date so the follow-up card can appear. After an opt-out, a later
// month also reopens the question. A letter in the same month may describe the same test.
const agreed = (file: RoadmapFile, r: ScreeningRule): boolean => answerIn(file, chainKeys(r)[1]) === AGREED_NOT_HAVING;
function dateOnly(file: RoadmapFile, r: ScreeningRule, scan: unknown, date: string | null, now: string): boolean {
  if (scan === FIT) return false;
  const held = screeningDate(answerIn(file, r.dateKey!), new Date(now));
  return opensFollowup(r, answerIn(file, chainKeys(r)[0])) && (!held || (agreed(file, r) && (validDay(asDay(date), { now }) ?? '').slice(0, 7) > held.slice(0, 7) && sameTest(r, scan, answerIn(file, r.choice.key))));
}
function takesLetter(file: RoadmapFile, r: ScreeningRule, scan: unknown, date: string | null, now: string): boolean {
  const [stored, result] = [r.choice.key, ...chainKeys(r)].map((key) => answerIn(file, key));
  if (scan === FIT) {
    const day = validDay(asDay(date), { now }), held = asDay(screeningDate(answerIn(file, r.dateKey!)));
    return !opensFollowup(r, result) && !agreed(file, r) && (!stored || stored === r.notStarted || stored === 'fit_annual')
      && (date === null || (day !== null && (!held || day > held)));
  }
  // While an abnormal result is stored, any other letter is probably about its follow-up. The form asks about it.
  return (dateOnly(file, r, scan, date, now) || ((!opensFollowup(r, result) || (r.newAbnormalRestarts === true && nextTestDone(file, r, date, now))) && (!stored || stored === r.notStarted || sameTest(r, scan, stored))))
    && (date === null || movesForward(file, r.dateKey!, date, now));
}

function fillFit(before: RoadmapFile['screenings'], changes: Partial<RoadmapFile['screenings']>) {
  // Materialize legacy field clocks. An object clock ahead of every field overrides weak writes on merge.
  const filled = fillFields(mergeFields(before, before), changes);
  const newest = Object.values(filled.fieldStamps!).map(clockOf).reduce((a, b) => cmpClock(a, b) >= 0 ? a : b);
  return { ...filled, ...newest };
}

const resultGiven = (result: string): boolean => result !== '' && result !== 'awaiting';

// Save screening fields atomically with the letter. Prefer findings so other letters cannot hide them, then
// methods, later dates and non-normal results. dateOnly ignores result and method.
export function writeScreeningDates(file: RoadmapFile, boxes: Iterable<Omit<ScreeningBox, 'type' | 'hint'>>, now: string): { file: RoadmapFile; written: number; labScreenings?: number } {
  const due = [...boxes].flatMap((box) => {
    const rule = SCREENING_RULES.find((r) => r.dateKey === box.key);
    const alone = !!rule?.result && dateOnly(file, rule, box.scan, box.date, now), result = alone ? '' : box.result ?? '', named = NAMED_TESTS[rule?.id ?? ''];
    if (!rule?.result || !box.ticked || box.date === null || (!alone && !(resultGiven(result) && rule.result.options.some((o) => o.value === result)))) return [];
    return [{ ...box, date: box.date, result, rule, finding: opensFollowup(rule, result), sets: box.scan === FIT ? 'fit_annual' : !alone && named?.scan === box.scan ? named?.sets : undefined }];
  }).sort((a, b) => Number(b.finding) - Number(a.finding) || Number(!!b.sets) - Number(!!a.sets) || cmpStr(asDay(b.date) ?? '', asDay(a.date) ?? '')
    || Number(a.result === 'normal') - Number(b.result === 'normal'));
  let out = file;
  const written = new Set<string>();
  let labScreenings = 0;
  for (const { key, date, scan, result, rule, finding, sets } of due) {
    if (!takesLetter(out, rule, scan, date, now) || (result && !finding && onlyAbnormal(out, rule))) continue;
    const save = (k: string, value: string, stamp?: typeof stampFields) => { out = saveRecordScreening(out, k, value, now, stamp); };
    if (scan === FIT) {
      const before = out.screenings;
      const changes: Partial<RoadmapFile['screenings']> = {};
      const collect: typeof stampFields = (obj, patch) => {
        Object.assign(changes, patch);
        return { ...obj, ...patch };
      };
      out = setScreening(out, key, date, now, collect);
      save(rule.choice.key, 'fit_annual', collect);
      if (finding) save(rule.result!.key, '', collect);
      save(rule.result!.key, result, collect);
      out = { ...out, screenings: finding ? stampFields(before, changes, now) : fillFit(before, changes) };
      labScreenings = 1;
      written.add(key);
      continue;
    }
    out = setScreening(out, key, date, now);
    if (sets && !answerIn(out, rule.choice.key)) save(rule.choice.key, sets, fillFields);
    // A finding starts its own follow-up. Any other result must never replace an answer this page has not read.
    if (finding) save(rule.result!.key, '');
    if (result) save(rule.result!.key, result, finding ? undefined : fillFields);
    written.add(key);
  }
  return { file: out, written: written.size, ...(labScreenings ? { labScreenings } : {}) };
}

// The screening form's own questions for this person. One that asks the method then asks the date and the result.
const formAsks = (file: RoadmapFile, key: string | undefined, { age, sex }: ScreeningPerson, now: string): boolean =>
  screeningForm(age, sex, screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), new Date(now))).some((s) => s.groups.some((g) => g.fields.some((f) => 'key' in f && f.key === key)));

export const screeningTickedByDefault = (person: ScreeningPerson): boolean => person.age !== undefined;

// `fixed` is undefined if unedited. Null clears even a month-only date.
// Pass undefined for `ticked` to use the default. Without age, eligibility is unknown.
export function screeningBox(
  metadata: Record<string, unknown> | null | undefined, start: LetterStart, fixed: string | null | undefined,
  ticked: boolean | undefined, person: ScreeningPerson, record: RoadmapFile, now: string, answered?: string,
): ScreeningBox | { line: string } | null {
  const type = screeningTypeShown(metadata, person);
  const rule = SCREENING_RULES.find((r) => r.id === type);
  if (!type || !rule?.result) return null;
  const date = fixed !== undefined ? fixed : start.day ?? start.month;
  const inForm = date !== null && formAsks(record, rule.choice.key, person, now) && screeningMonths('past', localDay(new Date(now))).includes(date.slice(0, 7));
  if (!takesLetter(record, rule, metadata?.scanType, date, now)) {
    if (metadata?.scanType === FIT) {
      const held = asDay(screeningDate(answerIn(record, rule.dateKey!)));
      if (metadata.picked && date && held && date <= held && takesLetter(record, rule, FIT, null, now)) {
        return { type, key: rule.dateKey!, date, scan: FIT, ticked: false, disabled: true, result: '', hint: '' };
      }
      if (metadata.printedResult === 'abnormal') return { line: positiveFit };
      return opensFollowup(rule, answerIn(record, rule.result.key)) && (!held || !date || date > held) ? { line: newerAbnormal } : null;
    }
    if (person.letters && fixed && !movesForward(record, rule.dateKey!, fixed, now)
      && (takesLetter(record, rule, metadata?.scanType, null, now) || takesLetter(record, rule, metadata?.scanType, start.day ?? start.month, now))) {
      return { type, key: rule.dateKey!, date: fixed, scan: metadata?.scanType, ticked: false, disabled: true, result: null, hint: SCREENING_BOX_TEXT.laterDocument };
    }
    if (date === null || !opensFollowup(rule, answerIn(record, rule.result.key)) || !movesForward(record, rule.dateKey!, date, now)) return null;
    const [, status, done] = chainKeys(rule), month = (key: string | undefined) => (screeningDate(answerIn(record, key)) ?? '').slice(0, 7);
    // "Normal" typed in the form ends the follow-up, so name that step only for the next due test, after a follow-up of the stored finding.
    const normalStep = inForm && month(rule.dateKey!) <= month(done) && takesLetter(record, { ...rule, newAbnormalRestarts: true }, metadata?.scanType, date, now);
    return { line: SCREENING_BOX_TEXT.notTaken(formAsks(record, status, person, now), normalStep) };
  }
  const result = rule.result.options.find((o) => o.value === answered)?.value ?? '', box = { type, key: rule.dateKey!, date, ticked: ticked ?? screeningTickedByDefault(person), scan: metadata?.scanType };
  return dateOnly(record, rule, metadata?.scanType, date, now) ? { ...box, result: null, hint: box.ticked && date ? SCREENING_BOX_TEXT[agreed(record, rule) ? 'askedAgain' : 'dateOnly'] : '' } : { ...box, result, hint: !resultGiven(result) ? SCREENING_BOX_TEXT.noResult(inForm)
    : onlyAbnormal(record, rule) && !opensFollowup(rule, result) ? SCREENING_BOX_TEXT.notTaken(formAsks(record, chainKeys(rule)[1], person, now), inForm) : '' };
}

export interface ResultQuestion { label: string; options: FormOption[]; value: string; hint?: string }
export function resultQuestion({ key, date, ticked, result, hint }: ScreeningBox): ResultQuestion | null {
  if (!ticked || date === null || result === null) return null;
  const { options } = SCREENING_RULES.find((r) => r.dateKey === key)!.result!;
  return { label: SCREENING_LABELS.result, options: selectOf(options), value: result, ...(hint ? { hint } : {}) };
}

export function answersBlockFit(rows: StoolTest[], fix: DocumentFix, record: RoadmapFile, now: string): boolean {
  const read = readStoolTest(rows);
  // A phone can draw the review from before an untick after it, so read the tick here too.
  if (read.kind !== 'clear' || fix.screening === false) return false;
  const day = validDay(fix.date === undefined ? read.day : fix.date, { now });
  return !!day && !takesLetter(record, ruleOf('colorectal'), FIT, day, now);
}

export function fitReview(rows: StoolTest[], fix: DocumentFix, person: ScreeningPerson, record: RoadmapFile, now: string) {
  const { age } = person;
  const read = readStoolTest(rows);
  if (read.kind === 'none') return null;
  const title = 'Colorectal screening: FIT test';
  if (age === undefined || !(age >= 35 && age <= 75)) {
    return read.kind === 'clear' && read.result === 'abnormal' ? { title, printed: read.printed, line: positiveFit } : null;
  }
  if (read.kind === 'unclear') return { title, line: `${normalStepText} ${newerAbnormal}` };
  const day = validDay(read.day, { now });
  const date = fix.date === undefined ? day : validDay(fix.date, { now });
  const ticked = fix.screening ?? (!!day && !read.symptoms);
  const answer = fix.result ?? (read.symptoms ? '' : read.result);
  const box = screeningBox({ screeningType: 'colorectal', scanType: FIT, printedResult: read.result, picked: !!fix.date }, { title, day, month: null }, date, ticked, person, record, now, answer);
  if (!box || 'line' in box) return box && { title, printed: read.printed, line: box.line };
  const line = [
    box.disabled && 'The test day must be later than your saved screening date.',
    box.disabled && read.result === 'abnormal' && positiveFit,
    read.symptoms && 'This test was ordered for symptoms, so it may not count as screening.',
  ].filter(Boolean).join(' ');
  return { title, screening: box, printed: read.printed, line: line || undefined };
}

/** A result with a hint is the page saying the letter changes nothing. */
export const readyLetter = (box?: ScreeningBox) => !!box?.ticked && !!box.date && (box.result === null || (resultGiven(box.result) && !box.hint));
export const readyFit = (box?: ScreeningBox) => !!box?.ticked && !!box.date && !!box.result && resultGiven(box.result);
