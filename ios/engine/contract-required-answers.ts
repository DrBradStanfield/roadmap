// A missing or null optional value reads as nil.
import * as z from '../../packages/health-core/src/zod';
import { text, flag, number } from './contract-wire';
import { maybe } from './contract-upload-view';
import { libraryLink, section, source } from './contract-library';
import { figure } from './contract-library-reading';

const map = <T extends z.ZodMiniType>(type: T) => z.record(text, type);
const strings = z.array(text);
const numbers = z.array(number);
const word = maybe(text);
const integer = z.int();
export const HEIGHT = z.object({ feet: integer, inches: integer }).check(z.meta({ id: 'HeightFeetInches' }));

const option = z.object({ value: text, label: text, disabled: maybe(flag) }).check(z.meta({ id: 'FormOption' }));
const field = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('choice'), key: text, label: text, options: z.array(option), value: text }),
  z.object({ kind: z.literal('month'), key: text, label: text, value: text, when: text, min: word }),
  z.object({ kind: z.literal('number'), key: text, label: text, hint: word, value: text }),
  z.object({ kind: z.literal('measurement'), metric: text, label: text }),
]).check(z.meta({ id: 'FormField', open: true }));
const group = z.object({ id: text, title: text, notes: strings, fields: z.array(field) }).check(z.meta({ id: 'FormGroup' }));
const forms = z.array(z.object({ id: text, title: text, intro: text, groups: z.array(group) }).check(z.meta({ id: 'FormSection' })));
const reference = z.object({ label: text, url: text }).check(z.meta({ id: 'PlanReference' }));
const product = z.object({ name: text, line: text, url: text }).check(z.meta({ id: 'USProduct' }));
const alcoholChoice = z.object({ label: text, answer: word }).check(z.meta({ id: 'AlcoholChoice' }));
const question = z.object({
  title: text, message: text, stillDrinks: text, choices: maybe(z.array(alcoholChoice)), dismiss: word,
}).check(z.meta({ id: 'AlcoholWords' }));
const shade = z.object({ colour: text, opacity: maybe(number) }).check(z.meta({ id: 'CardFigureShade' }));
const mark = z.object({
  label: text, shape: z.enum(['dot', 'block']).check(z.meta({ id: 'CardFigureShape', open: true })), fill: shade, edge: maybe(shade),
}).check(z.meta({ id: 'CardFigureMark' }));
const cardFigure = z.object({ figure, legendLabel: text, legend: z.array(mark), steps: strings }).check(z.meta({ id: 'CardFigure' }));
const suggestion = z.object({
  id: text, category: text, priority: text, title: text, description: text, link: word, reason: word, guidelines: maybe(strings),
  references: maybe(z.array(reference)), ingredients: maybe(strings), usProduct: maybe(product), alcoholQuestion: maybe(question), authority: word, plain: maybe(flag), figure: maybe(cardFigure), readingDate: word,
}).check(z.meta({ id: 'Suggestion' }));
const suggestions = z.array(suggestion);
const point = z.object({ text, sources: z.array(reference) }).check(z.meta({ id: 'SupplementPoint' }));
const inside = z.object({ title: text, card: maybe(suggestion), note: word, sources: maybe(z.array(reference)) }).check(z.meta({ id: 'SupplementInsideRow' }));
// `image` is an asset catalog name plus its extension.
const productCard = z.object({
  product: text, headline: word, subline: word, points: z.array(point), lines: strings, link: maybe(reference), inside: z.array(inside),
  image: word, safety: maybe(strings),
}).check(z.meta({ id: 'SupplementProductCard' }));
const listRow = z.object({
  key: text, name: text, title: text, line: word, card: maybe(suggestion), dose: flag,
  product: maybe(productCard), ticked: flag, savedName: word, savedKey: word, confirmInCard: maybe(flag),
}).check(z.meta({ id: 'SupplementListRow' }));
const supplementList = z.object({
  words: z.object({ inside: text, whichOne: text, placeholder: text, confirm: word }).check(z.meta({ id: 'SupplementListWords' })),
  rows: z.array(listRow),
  group: maybe(z.object({ title: text, rows: z.array(listRow) }).check(z.meta({ id: 'SupplementListGroup' }))),
  others: strings, lines: strings, fdaLine: word,
}).check(z.meta({ id: 'SupplementList' }));
const supplement = z.object({
  key: text, name: text, dose: maybe(number), unit: word, startedDay: text, stoppedDay: word,
}).check(z.meta({ id: 'SupplementEntry' }));
const supplementSaved = z.object({ key: text, name: text, dose: maybe(number), unit: word }).check(z.meta({ id: 'SupplementSaved' }));
const choice = z.object({ key: text, name: text, featured: flag, dose: maybe(number), unit: word }).check(z.meta({ id: 'SupplementChoice' }));
const supplements = z.object({
  active: z.array(supplement), stopped: z.array(supplement), choices: z.array(choice), units: strings, takenNames: maybe(strings),
  layout: maybe(z.object({ order: strings, taking: text, cards: text, add: text }).check(z.meta({ id: 'SupplementLayout' }))),
  list: maybe(supplementList),
}).check(z.meta({ id: 'SupplementsView' }));
const medicineChoice = z.object({ value: text, label: text, doses: numbers }).check(z.meta({ id: 'RecordMedicineChoice' }));
export const medicine = z.object({
  key: text, topic: text, label: text, status: word, summary: word, drug: word, dose: maybe(number), doseUnit: word,
  choices: z.array(medicineChoice), typedDose: flag,
}).check(z.meta({ id: 'RecordMedicineRow' }));
const screening = z.object({
  id: word, method: text, methodLabel: text, date: text, dateLabel: text, result: word, resultLabel: word, derived: flag, current: maybe(flag),
}).check(z.meta({ id: 'ScreeningHistoryEntry' }));

const profile = z.object({
  sex: word, birthYear: maybe(integer), birthMonth: maybe(integer), height: word, heightUnit: text,
  feetInches: maybe(HEIGHT), heightText: word, alcohol: word,
}).check(z.meta({ id: 'MyDataProfile' }));
const latest = z.object({ id: text, value: text, day: text }).check(z.meta({ id: 'LatestValue' }));
const row = z.object({
  metric: text, label: text, unit: text, latest: maybe(latest), trend: maybe(numbers), switchable: maybe(flag),
  target: word, previous: word, series: word,
}).check(z.meta({ id: 'MyDataRow' }));
const egfr = z.object({ value: text, unit: text, day: text, source: text, previous: word, trend: numbers }).check(z.meta({ id: 'EgfrRow' }));
const range = z.object({
  min: number, max: number, minExclusive: maybe(flag), above: word, below: word,
}).check(z.meta({ id: 'MetricInputRange' }));
const band = z.object({ band: text, label: text, from: maybe(number), below: maybe(number) }).check(z.meta({ id: 'Vo2MaxBand' }));
const bands = z.object({
  sex: text, fromAge: integer, toAge: integer, bands: z.array(band), note: text,
}).check(z.meta({ id: 'Vo2MaxBands' }));

const numberedItem = z.object({ marker: text, text }).check(z.meta({ id: 'ShelfNumberedItem' }));
const block = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('heading'), level: integer, text }),
  z.object({ kind: z.literal('paragraph'), text }),
  z.object({ kind: z.literal('bullets'), items: strings }),
  z.object({ kind: z.literal('numbered'), items: z.array(numberedItem) }),
  z.object({ kind: z.literal('table'), rows: z.array(strings) }),
]).check(z.meta({ id: 'ShelfBlock', open: true }));
const original = z.object({ name: text, mimeType: text, previewName: word }).check(z.meta({ id: 'DocumentFile' }));
const document = z.object({
  id: text, title: text, typeLabel: text, day: word, content: text, blocks: maybe(z.array(block)), sourceFileName: word, original: maybe(original),
}).check(z.meta({ id: 'ShelfDocument' }));
const planRows = z.object({
  weightTarget: word, cholesterol: strings, nonHdlOpens: word, egfrOpens: word, egfrHides: word, egfrOnPage: word, tilePages: map(strings),
  listsPsa: maybe(flag), offersPsa: maybe(flag),
}).check(z.meta({ id: 'PhonePlanRows' }));
const topicBand = z.object({ light: text, dark: text }).check(z.meta({ id: 'TopicBand' }));
const topicLabel = z.object({ topic: text, title: text, shortcut: text, band: maybe(topicBand), tint: maybe(topicBand) }).check(z.meta({ id: 'TopicLabel' }));
const documents = z.object({ scans: z.array(document), others: z.array(document) }).check(z.meta({ id: 'ShelfDocuments' }));
const data = z.object({
  unitSystem: text, lpaUnit: word, eraseEpoch: maybe(integer), unreadableNote: word, profile,
  vitals: z.array(row), bloodTests: z.array(row), psa: row, labTests: maybe(z.array(row)),
  medications: forms, medicines: maybe(z.array(medicine)), egfr: maybe(egfr),
  screeningHistory: maybe(map(z.array(screening))), screeningResults: maybe(map(z.array(option))), screeningResultQuestions: maybe(map(text)),
  firstDue: maybe(z.object({ id: text, text }).check(z.meta({ id: 'FirstDue' }))), testDates: maybe(map(text)),
  screenings: forms, screeningNote: word, supplements,
  months: z.object({ past: strings, future: strings }).check(z.meta({ id: 'ScreeningMonths' })),
  vo2Bands: maybe(bands), inputRanges: maybe(map(map(range))), documents: maybe(documents),
  alcoholAnswers: maybe(z.object({ unanswered: text, options: z.array(option) }).check(z.meta({ id: 'AlcoholAnswers' }))),
  planRows: maybe(planRows), topicLabels: maybe(z.array(topicLabel)), whtr: maybe(row),
}).check(z.meta({ id: 'MyData' }));

const cards = z.array(z.object({ category: text, priority: text, suggestions }).check(z.meta({ id: 'PlanCard' })));
export const sections = z.array(z.object({ key: text, title: text, cards, ownershipLine: word }).check(z.meta({ id: 'PlanSection' })));
const topics = z.object({
  sections: z.array(z.object({ topic: text, cards, ownershipLine: word }).check(z.meta({ id: 'TopicSection' }))),
  screenings: z.array(z.object({ group: word, suggestions }).check(z.meta({ id: 'PlacedSuggestions' }))),
}).check(z.meta({ id: 'TopicLayout' }));
const tile = z.object({
  key: text, label: text, value: text, unit: text,
  status: maybe(z.object({ label: text }).check(z.meta({ id: 'TileStatus' }))), about: text,
}).check(z.meta({ id: 'StatTile' }));
const view = z.object({ screening: text, label: text, paragraphs: strings }).check(z.meta({ id: 'ScreeningView' }));
const placement = z.object({ underRows: strings, amongCards: strings, cardsAbove: integer, last: strings }).check(z.meta({ id: 'QuestionPlacement' }));
const questionCard = z.object({
  id: text, label: text, lead: text, intro: word, suggestionId: word, sections: z.array(section), sources: z.array(source), foldSources: maybe(flag),
}).check(z.meta({ id: 'QuestionCard' }));
const questions = z.object({ cards: z.array(questionCard), topics: map(placement) }).check(z.meta({ id: 'QuestionCards' }));
// A failed plan sends only error, planError and the question cards.
const plan = z.object({
  sections: maybe(sections), tiles: maybe(z.array(tile)), error: word, planError: maybe(flag),
  usProducts: maybe(sections), topics: maybe(topics), screeningViews: maybe(z.array(view)), questions: maybe(questions),
}).check(z.meta({ id: 'ScreenPlan' }));
export const screeningSeen = z.object({ method: text, date: text, result: text }).check(z.meta({ id: 'ScreeningSeen' }));
const sheetTest = z.object({ id: word, method: text, date: text, result: word, line: word }).check(z.meta({ id: 'SheetTest' }));
const screeningPage = z.object({
  latest: maybe(sheetTest), shown: strings, followup: strings, asked: strings, past: z.array(sheetTest), methodQuestion: word, adds: flag,
  tests: maybe(z.object({ methods: z.array(option), results: z.array(option), resultQuestion: text }).check(z.meta({ id: 'SheetChoices' }))),
  seen: maybe(screeningSeen),
  guide: maybe(libraryLink),
}).check(z.meta({ id: 'ScreeningPage' }));
const healthLine = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('row'), id: text, target: word }),
  z.object({ kind: z.literal('derived'), id: text, opens: text, label: word, target: word }),
  z.object({ kind: z.literal('suggestion'), id: text, question: word }),
  z.object({ kind: z.literal('screening'), id: text, title: text, summary: word, due: word, line: word, suggestions: strings, row: word, add: word, page: maybe(screeningPage) }),
  z.object({ kind: z.literal('question'), id: text }),
  z.object({ kind: z.literal('medicine'), id: text, add: word }),
  z.object({ kind: z.literal('supplement'), id: text, source: text, heading: word, day: word, addDose: word, tick: maybe(supplementSaved), asks: maybe(flag) }),
  z.object({ kind: z.literal('stopped'), id: text, heading: word, day: text, action: text, addDose: word }),
  z.object({ kind: z.literal('action'), id: text, label: text }),
  z.object({ kind: z.literal('slot'), id: text }),
]).check(z.meta({ id: 'HealthLayoutLine', open: true }));
const healthGroup = z.object({ heading: word, badge: word, category: word, lines: z.array(healthLine), foot: word }).check(z.meta({ id: 'HealthLayoutGroup' }));
const healthTopic = z.object({ id: text, groups: z.array(healthGroup) }).check(z.meta({ id: 'HealthLayoutTopic' }));
const notice = z.object({ title: text, text, action: word }).check(z.meta({ id: 'HealthLayoutNotice' }));
const layout = z.object({
  topics: z.array(healthTopic), shortcuts: strings, notice: maybe(notice), disclaimer: text, fdaLine: word,
}).check(z.meta({ id: 'HealthLayout' }));
export const SCREEN = z.object({ myData: data, plan, movedRecord: word, erase: word, layout: maybe(layout), alerts: maybe(suggestions) }).check(z.meta({ id: 'ScreenAnswer' }));

const historyRow = z.object({
  id: text, value: text, day: text, status: text, current: flag, correction: flag,
  systolic: word, diastolic: word, systolicLimit: word, diastolicLimit: word, systolicValue: maybe(number), diastolicValue: maybe(number),
  pairIds: maybe(strings), bound: maybe(number), unit: word, number: maybe(number),
}).check(z.meta({ id: 'MetricHistoryRow' }));
const marker = z.object({ id: text, day: text, label: text }).check(z.meta({ id: 'HistoryMarker' }));
export const HISTORY = z.object({
  metric: text, label: text, unit: text, rows: z.array(historyRow), unitsNote: word,
  trend: maybe(numbers), excluded: flag, markers: maybe(z.array(marker)), singleReadingLine: word,
}).check(z.meta({ id: 'MetricHistory' }));

// Undo and seen go back to the engine unchanged.
const lines = z.array(z.object({ text, replaces: word }).check(z.meta({ id: 'ChatEditLine' })));
export const CHAT_EDITS = z.object({
  medications: maybe(z.object({ lines, undo: maybe(z.unknown()), refusal: word }).check(z.meta({ id: 'ChatEditMedications' }))),
  review: maybe(z.object({ lines, refusal: word, seen: maybe(z.unknown()) }).check(z.meta({ id: 'ChatEditReview' }))),
}).check(z.meta({ id: 'ChatEditsPreview' }));

const item = z.object({
  category: text, group: text, label: text, dueAt: text, overdue: flag, dueText: text,
}).check(z.meta({ id: 'ReminderItem' }));
const notification = z.object({
  id: text, fireDay: text, categories: strings, hour: maybe(integer),
}).check(z.meta({ id: 'ReminderNotification' }));
export const REMINDERS = z.object({
  eraseEpoch: integer, upcoming: z.array(item), notifications: z.array(notification), firstSeen: maybe(map(text)),
}).check(z.meta({ id: 'PhoneReminders' }));

// The types do not require exact keys below the top level, myData and both plan cases.
type Screen = import('../../packages/health-core/src/record-screen').RecordScreen<import('./documents').DocumentShelf> & { erase: string };
type Reader = z.infer<typeof SCREEN>;
type ReadonlyFields<T> = { readonly [K in keyof T]: ReadonlyFields<T[K]> };
type Fits<Expected, Actual extends Expected> = Actual;
// The phone reports elapsed plan time, which the required-answer schema omits.
type ProducerOnlyPlanFields = 'ms';
// Frozen for older apps but no longer sent.
type RetiredPlanFields = 'usProducts';
type Keys<T> = T extends unknown ? keyof T : never;
export type ScreenCompatibility = [
  Fits<ReadonlyFields<Reader>, Screen>,
  Fits<keyof Screen, keyof Reader>,
  Fits<keyof Screen['myData'], keyof Reader['myData']>,
  Fits<Keys<Screen['plan']>, Exclude<keyof Reader['plan'], RetiredPlanFields>>,
  Fits<keyof Reader, keyof Screen>,
  Fits<keyof Reader['myData'], keyof Screen['myData']>,
  Fits<keyof Reader['plan'] | ProducerOnlyPlanFields, Keys<Screen['plan']>>,
];
