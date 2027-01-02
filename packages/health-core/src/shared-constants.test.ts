/**
 * US-25 AC42: the iPhone's hand-held copies of health-core values, held to one table generated
 * from health-core (ios/HealthRoadmapTests/SharedConstantsTableTests.swift). The phone keeps
 * them as native constants, never an engine call; the table is the pin. `birthYearMin` is
 * BIRTH_YEAR_MIN (validation.ts); `latestBirthMonth` is the latest month `birthInFuture` takes
 * for a year at a moment (DayText.latestBirthMonth); `heightFeet` and `heightInches` are the
 * feet and inches `cmToFeetInches` gives across UNIT_DEFS' height range (FeetInchesSheet's
 * wheels); `advancePauseMs` is ADVANCE_PAUSE_MS (SystolicAdvance.pause); `metricTint` and
 * `labTint` are metric-tint.ts (MetricChart.palette's light values; US-83 AC4: `metricTintDark` and `labTintDark` its dark ones,
 * `markerTint` MetricChart.markerColor); `lpaUnits` is LPA_UNITS, in
 * its order (RecordStore.lpaUnits, US-25 AC43). US-25 AC55: `topicIds` is TOPICS' order (HealthTopic's
 * cases); `uploadLabsPlacements` is UPLOAD_LABS_PLACEMENTS (HealthTopic.uploadLabsEvent); `syncWords` are the three save words both
 * clients say (sync-words.ts, SyncStatusText.headline), `{provider}` for the provider's name; US-09
 * AC76: `syncProblemWords` are sync-words.ts' sign-in and not-reached words with the iPhone's place
 * (the "Sign in again" rows, OAuthClient.Failure.signInAgain, SyncProblem's unreachable words); `recordChangedSinceAsked` is RECORD_CHANGED_SINCE_ASKED (ChatEdits.moved);
 * `chatDeleted` is the chat step's line beside a record not erased (EraseText.failed, notWritten).
 * US-03 AC14: `pressureOrder` is PRESSURE_ORDER (BloodPressureSheet.pressureOrder, the line under its boxes).
 * US-25 AC13j: `typedValueKept` is TYPED_VALUE_KEPT (AppleHealthSection.typedKept, in Settings).
 * US-52 AC28: `chat` is the question cap MAX_CHARS, MAX_HISTORY_MESSAGES and CUT_NOTICE (ChatLimits), and `cuts` are
 * cutText's answers, replayed by ChatLimits.cut.
 * US-83 AC8: `eraseWords` are Android's "Delete all my data"; those the iPhone says too are held to EraseText, "iPhone" for "phone".
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift
 * copies against the changed values; (3) set `tableSHA256` in SharedConstantsTableTests.swift
 * to `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { APPLE_HEALTH_WARNING } from './erase-outcome';
import { DOCUMENT_FOLDERS } from './document-path';
import { ORIGINAL_WORDS } from './entry-words';
import { sleepRules } from './live-sleep';
import { fitnessRules, liveDisplay } from './live-maths';
import { liveCases } from './live-maths-cases';
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAB_EGFR, egfrSubject } from './plan-rows';
import { BLOOD_TEST_WORDS, CHART_WORDS, DOCUMENT_WORDS, ENTRY_WORDS, FIGURE_WORDS, MEDICINE_WORDS, PAGE_WORDS, PHONE_WORDS, QUESTION_WORDS, REMINDER_WORDS, SCREENING_WORDS, SUPPLEMENT_WORDS } from './entry-words';
import { ERASE_WORDS } from './erase-words';
import { SCREENING_GUIDES } from './screening-page';
import { MOVE_CHANGED } from './move-test-view';
import { ADVANCE_PAUSE_MS } from './bp-advance';
import { TYPED_VALUE_KEPT } from './device-import';
import { cutText, MAX_HISTORY_MESSAGES } from './chat-history';
import { CUT_NOTICE, MAX_CHARS } from './chat-turn';
import { RECORD_CHANGED_SINCE_ASKED } from './erase';
import { eraseOutcomeWords } from './erase-outcome';
import { LAB_TINT, LAB_TINT_DARK, MARKER_TINT, METRIC_TINT, METRIC_TINT_DARK } from './metric-tint';
import { categoryWords } from './plan-card-words';
import { TOPICS } from './plan-sections';
import { UPLOAD_LABS_PLACEMENTS } from './upload-events';
import { FILE_NOTICE_TEXT, UPLOAD_LABS_LABEL, UPLOAD_TEXT } from './upload-text';
import { UPLOAD_LIMITS } from './upload-rules';
import { CHANGES_WAIT_ON, NOT_REACHED, NOT_SYNCED, PLACE, SAVING_TO, SIGN_IN_AGAIN, SIGN_IN_TO_KEEP_SYNCING, SYNCED_TO } from './sync-words';
import { liveWords } from './phone-words';
import { LPA_UNITS, UNIT_DEFS } from './units';
import { cmToFeetInches } from './units-display';
import { BIRTH_YEAR_MIN, PRESSURE_ORDER, birthInFuture } from './validation';

/** Moments either side of a month's and a year's start at UTC+14, where `birthInFuture` judges them. */
const MOMENTS = [
  { now: '2026-06-30T09:59:59Z', years: [2026, 2025] },
  { now: '2026-06-30T10:00:00Z', years: [2026, 2025] },
  { now: '2026-12-31T09:59:59Z', years: [2026, 2025] },
  { now: '2026-12-31T10:00:00Z', years: [2027, 2026] },
  { now: '2027-01-15T00:00:00Z', years: [2027, 2026, BIRTH_YEAR_MIN] },
];

/** Texts and caps either side of a cut, an emoji astride it, and one whole under it. */
const CUTS: [string, number][] = [['abcd', 3], ['abc', 3], ['ab', 3], ['ab\u{1F600}c', 3], ['ab\u{1F600}c', 4], ['\u{1F600}', 1], ['e\u0301x', 1], ['', 0]];

const latestMonth = (year: number, now: string) => Math.max(...[...Array(12).keys()].map((m) => m + 1).filter((m) => !birthInFuture(year, m, now)));

/** The smallest and largest feet and inches any height in range prints as, sampled each hundredth of an inch. */
function feetAndInches() {
  const { min, max } = UNIT_DEFS.height.validationRange.si;
  const shown: { feet: number; inches: number }[] = [];
  for (let inch = Math.ceil(min / 2.54 * 100); inch <= Math.floor(max / 2.54 * 100); inch++) shown.push(cmToFeetInches(inch / 100 * 2.54));
  const span = (key: 'feet' | 'inches') => ({ min: Math.min(...shown.map((s) => s[key])), max: Math.max(...shown.map((s) => s[key])) });
  return { heightFeet: span('feet'), heightInches: span('inches') };
}


// US-83 AC5. Keep the fictional examples in Swift and its generated fixture only.
function welcomeWords() {
  const view = swiftSource('App/WelcomeView.swift');
  const story = swiftSource('App/WelcomeStory.swift');
  const headings = [...story.matchAll(/Heading\(title: "([^"]+)"/g)].map(m => m[1]);
  const examples = [...story.matchAll(/Row\(symbol: .*?label: "([^"]+)", value: (.*?), unit: (.*?)\)/g)];
  const rows = (us: boolean) => {
    const pick = (text: string) => {
      const [, first, second] = /^(?:us \? )?"([^"]+)"(?: : "([^"]+)")?$/.exec(text)!;
      return us || !second ? first : second;
    };
    return examples.map(([, label, value, unit]) => ({ label, value: pick(value), unit: pick(unit) }));
  };
  return {
    title: /Text\("([^"]+)"\)\s*\.font\(\.largeTitle/.exec(view)![1],
    start: /Button\("([^"]+)"\) \{ apply\(\.getStarted/.exec(view)![1],
    education: /static let text = "([^"]+)"/.exec(swiftSource('App/EducationNote.swift'))![1],
    numbers: headings[0], record: headings[1], privacy: headings[2],
    recorded: /Text\("([^"]+)"\)\.font\(\.caption\)/.exec(story)![1],
    never: /Label\("([^"]+)", systemImage: locked/.exec(story)![1],
    steps: [.../private let steps: (.*)/.exec(story)![1].matchAll(/, "([^"]+)"\)/g)].map(m => m[1]),
    si: rows(false), conventional: rows(true),
  };
}

// US-83 AC5. Only the first sentence of the last tip applies without lab upload.
function tour() {
  const tips = swiftSource('Onboarding/TourTips.swift');
  const state = swiftSource('Onboarding/TourState.swift');
  const view = swiftSource('MyDataView.swift');
  const order = /case notStarted, (.*), done/.exec(state)![1].split(', ');
  const lines = new Map([...tips.matchAll(/static let step = TourStep\.(\w+)\s+static func line.*? \{ (?:"\\\()?"([^"]+)"/g)].map(m => [m[1], m[2]]));
  const [done, next] = /func nextTitle.*\? "([^"]+)" : "([^"]+)"/.exec(tips)!.slice(1);
  const skip = /button\("([^"]+)", skip/.exec(tips)![1];
  const rows = /let rows = \[(page\..*?)\]/.exec(view)![1].split(', ').map(row => row.slice(5));
  const counter = (name: string, index: number) => new RegExp('(?:var|func) ' + name + '\\b.*?"([^"]+)"').exec(tips)![1]
    .replace(/\\\(step.rawValue\)|\{index\}/, String(index + 1)).replace(/\\\(tipCount\)|\{count\}/, String(order.length));
  return {
    saves: Number(/endsTour: Bool .*>= (\d+)/.exec(swiftSource('Onboarding/CloudPrompt.swift'))![1]),
    visible: Number(/min\(frame.height, (\d+)\)/.exec(state)![1]),
    tips: order.map((step, index) => {
      const line = lines.get(step)!;
      const last = index === order.length - 1;
      return {
        step, line,
        counter: counter('counter', index), spoken: counter('spokenCounter', index),
        next: last ? done : next, skip: last ? null : skip,
        rows: step === 'snapshot' ? rows : [],
        topic: step === 'foundation' ? /firstWeightCard: String.*self\[\.(\w+)\]/.exec(swiftSource('TopicPlan.swift'))![1] : step,
      };
    }),
  };
}

function generate() {
  return {
    reference: 'packages/health-core/src/validation.ts, units.ts, units-display.ts, bp-advance.ts, metric-tint.ts, plan-sections.ts, upload-events.ts, upload-rules.ts, erase.ts, erase-outcome.ts, sync-words.ts, chat-turn.ts, chat-history.ts, device-import.ts',
    liveDisplay, liveCases: liveCases(),
    birthYearMin: BIRTH_YEAR_MIN,
    latestBirthMonth: MOMENTS.flatMap(({ now, years }) => years.map((year) => ({ now, year, month: latestMonth(year, now) }))),
    ...feetAndInches(),
    advancePauseMs: ADVANCE_PAUSE_MS,
    metricTint: METRIC_TINT,
    labTint: LAB_TINT,
    metricTintDark: METRIC_TINT_DARK,
    labTintDark: LAB_TINT_DARK,
    markerTint: MARKER_TINT,
    lpaUnits: LPA_UNITS,
    topicIds: TOPICS.map((t) => t.topic),
    uploadLabsPlacements: UPLOAD_LABS_PLACEMENTS,
    phoneUploadLimits: UPLOAD_LIMITS.phone,
    syncWords: { saving: SAVING_TO('{provider}'), synced: SYNCED_TO('{provider}'), notSynced: NOT_SYNCED },
    syncProblemWords: { signInAgain: SIGN_IN_AGAIN('{provider}'), signInDetail: SIGN_IN_TO_KEEP_SYNCING, notReached: `${NOT_REACHED('{provider}')}. ${CHANGES_WAIT_ON(PLACE.phone)}` },
    recordChangedSinceAsked: RECORD_CHANGED_SINCE_ASKED,
    chatDeleted: eraseOutcomeWords({ record: 'failed', reason: '', chat: 'erased' }).trim(),
    welcomeWords: welcomeWords(),
    tour: tour(),
    entryWords: ENTRY_WORDS, questionWords: QUESTION_WORDS, reminderWords: REMINDER_WORDS, eraseWords: ERASE_WORDS, screeningWords: SCREENING_WORDS, supplementWords: SUPPLEMENT_WORDS, medicineWords: MEDICINE_WORDS, bloodTestWords: BLOOD_TEST_WORDS, chartWords: CHART_WORDS, figureWords: FIGURE_WORDS, documentWords: DOCUMENT_WORDS, phoneWords: PHONE_WORDS,
    pressureOrder: PRESSURE_ORDER,
    typedValueKept: TYPED_VALUE_KEPT,
    chat: {
      questionChars: MAX_CHARS, historyMessages: MAX_HISTORY_MESSAGES, cutNotice: CUT_NOTICE,
      cuts: CUTS.map(([text, max]) => ({ text, max, kept: cutText(text, max) })),
    },
  };
}

const swiftTests = () => readCode(join(__dirname, '../../../ios/HealthRoadmapTests/SharedConstantsTableTests.swift'));
/** A label the iPhone draws from the phone words (`phoneWords.entry.save`, US-25 AC94) reads here as its packaged text. */
const swiftSource = (file: string) => readCode(join(__dirname, '../../../ios/HealthRoadmap', file.includes('/') ? file : `MyData/${file}`))
  .replace(/\b(?:phoneWords|words)\.(\w+)\.(\w+)/g, (_, group: string, key: string) => {
    const word = (liveWords as Record<string, Record<string, string>>)[group]?.[key];
    if (word === undefined) throw new Error(`${file}: no phone word ${group}.${key}`);
    return `"${word}"`;
  });

describe('US-25 AC42: the iPhone\'s copied constants, generated from health-core', () => {
  it('US-83 AC13, AC14, AC16, AC28, AC29, AC30, AC62 and AC64: record pages use the words on the iPhone', async () => {
    const said = ['RecordSection', 'RecordExport', 'MetricRead', 'MetricDetailView', 'MoveTestFlow', 'MoveTestSheet', 'Library/LibraryLabels'].map(name => swiftSource(name + '.swift')).join('\n').replace('\\(label)', '{label}').replace('\\(RecordExport.fileName)', '{file}');
    const { exportFailed, ...iphone } = PAGE_WORDS;
    expect(exportFailed).toBe('Your record could not be exported.');
    for (const word of Object.values(iphone)) expect(said).toContain('"' + word + '"');
    expect(said).toContain(MOVE_CHANGED);
    const page = egfrSubject(false, false);
    if (page.kind !== 'core') throw new Error('Missing calculated result page');
    const reminders = swiftSource('Reminders/RemindersSection.swift');
    const refusal = {
      notificationsOff: /\.alert\("([^"]+)"/.exec(reminders)![1],
      allowNotifications: /message: \{\s*Text\("([^"]+)"/.exec(reminders)![1],
      ok: /Button\("([^"]+)", role: \.cancel/.exec(reminders)![1],
      uploadTip: liveWords.tour.bloodTests + /( You can upload[^"]+)"/.exec(swiftSource('Onboarding/TourTips.swift'))![1],
    };
    const hint = (file: string) => /\.accessibilityHint\("([^"]+)"\)/.exec(swiftSource(file + '.swift'))![1];
    const connected = /"Connected to"/.exec(swiftSource('Sync/SyncView.swift'))![0].slice(1, -1);
    const ticks = /\.accessibilityHint\(ticked \? "([^"]+)" : "([^"]+)"/.exec(swiftSource('SuggestedSupplements.swift'))!;
    const actions = {
      editTestHint: hint('ScreeningSheet'), stopHint: ticks[1], addHint: ticks[2],
      healthConnected: connected + liveDisplay.words.connect.slice('Connect'.length),
      correct: /Button\("([^"]+)", action: open\)/.exec(swiftSource('MetricDetailView.swift'))![1],
      correctionHint: hint('HistoryRow'), guideHint: hint('QuestionCardButton'),
      browserHint: hint('SupplementProductBody'), uploadHint: hint('MyDataView+Sections'), undoHint: hint('Chat/ChatEdits'),
      settings: /\.navigationTitle\("([^"]+)"\)/.exec(swiftSource('MyDataView.swift'))![1],
      record: /func record\(\) -> Self \{ Self\(title: "([^"]+)"/.exec(swiftSource('SectionTitle.swift'))![1],
    };
    const table = { ...actions, ...refusal, parent: page.metric, derived: LAB_EGFR, results: 'lab:' + LAB_EGFR, ...PAGE_WORDS, moveChanged: MOVE_CHANGED };
    await expect(JSON.stringify(table, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/page-words.json');
  });

  it('US-83 AC4: Android opens the same originals in the iPhone’s words', async () => {
    const page = swiftSource('DocumentPage.swift');
    for (const key of ['open', 'offline', 'signIn', 'opening', 'missing'] as const)
      expect(page).toContain(ORIGINAL_WORDS[key]);
    expect(page).toContain(ORIGINAL_WORDS.kind.replace('this phone', 'the iPhone'));
    expect(ORIGINAL_WORDS.page).toBe('Page {page} of {count}');
    const originals = { words: ORIGINAL_WORDS, folders: [...new Set(Object.values(DOCUMENT_FOLDERS))] };
    await expect(JSON.stringify(originals, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/originals.json');
  });

  it('US-83 AC22: fitness ranges and summaries', async () => {
    await expect(JSON.stringify({ ...fitnessRules, sleep: sleepRules }, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/fitness-rules.json');
    const fitness = liveDisplay.measures.filter(m => m.topic === 'fitness');
    expect(fitness.map(m => fitnessRules.fitness[m.key].opening)).toEqual(['M', 'W', 'D']);
    expect(fitness.map(m => fitnessRules.fitness[m.key].bucket)).toEqual(['average', 'average', 'total']);
  });

  it('US-83 AC22: live dates, coverage, empty buckets and trends', () => {
    const { nights, overlaps, summaries, trends } = liveCases();
    for (const row of nights) expect(row.result).toBe(row.expected);
    expect(overlaps.map(row => row.seconds)).toEqual([0, 8, 2]);
    expect(summaries.map(row => row.average)).toEqual([null, null, 0, 2, 1.5]);
    expect(summaries.map(row => row.asleep)).toEqual([null, null, null, 3, 1.5]);
    expect(summaries.map(row => row.total)).toEqual([null, null, 0, 6, 3]);
    expect(trends.map(row => row.selected)).toEqual([[], [0], [29, 0], [48, 47, 46, 45, 44, 30, 0]]);
  });

  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/shared-constants.json');
  });

  it('matches the hash the Swift copies were checked against', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/shared-constants.json'))).digest('hex');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swiftTests())?.[1];
    expect(pinned, 'the table changed: check the Swift copies, then update tableSHA256').toBe(hash);
  });

  // CI runs no Swift, so a value changed only in Swift is caught here too: each declaration
  // must be one whole line of plain numbers, or the match fails.
  it('the Swift declarations equal the table', () => {
    const table = generate();
    const one = (file: string, pattern: string) => {
      const m = new RegExp(`^[ \\t]*${pattern}[ \\t]*$`, 'm').exec(swiftSource(file));
      expect(m, `${file}: ${pattern}`).not.toBeNull();
      return m!.slice(1).map((value) => Number(value.replace(/_/g, '')));
    };
    expect(one('DayText.swift', 'static let earliestBirthYear = (\\d+)')).toEqual([table.birthYearMin]);
    expect(one('FeetInchesSheet.swift', 'static let feetRange = (\\d+)\\.\\.\\.(\\d+)')).toEqual([table.heightFeet.min, table.heightFeet.max]);
    expect(one('FeetInchesSheet.swift', 'static let inchesRange = (\\d+)\\.\\.\\.(\\d+)')).toEqual([table.heightInches.min, table.heightInches.max]);
    expect(one('SystolicAdvance.swift', 'static let pause = Duration\\.milliseconds\\((\\d+)\\)')).toEqual([table.advancePauseMs]);

    expect(swiftSource('Health/AppleHealthSection.swift')).toContain(`static let typedKept = "${table.typedValueKept}"`);

    // Older engines omit these fields. Check the defaults and the names wired into Limits.today.
    const reader = 'LabUpload/LabFileReader.swift';
    const rules = 'LabUpload/UploadRules.swift';
    const limits = table.phoneUploadLimits;
    expect(one(reader, 'static let maxPages = (\\d+)')).toEqual([limits.pdfPages]);
    expect(one(reader, 'static let maxTextChars = ([\\d_]+)')).toEqual([limits.textPageChars]);
    expect(one(reader, 'static let textThreshold = (\\d+)')).toEqual([limits.textPageThreshold]);
    // The folder cap also bounds the ZIP member count in Rules.init.
    const files = one(reader, 'static let maxFolderFiles = (\\d+)');
    expect(files).toEqual([limits.filesPerPick]);
    expect(files).toEqual([limits.zipMembers]);
    const bytes = (name: string) => one(reader, `static let ${name} = (\\d+) \\* 1024 \\* 1024`)[0] * 1024 * 1024;
    expect(bytes('maxFileBytes')).toBe(limits.fileBytes);
    expect(bytes('maxFolderBytes')).toBe(limits.folderBytes);
    expect(one(rules, 'static let today = Limits\\(pdfPages: maxPages, textPageChars: maxTextChars, photoPx: (\\d+), filesPerPick: maxFolderFiles, fileTypes: mimeTypes\\)')).toEqual([limits.photoPx]);
    expect(swiftSource(rules)).toMatch(/^[ \t]*var textPageThreshold = textThreshold[ \t]*$/m);
    expect(one(rules, 'var pdfRenderScale = (\\d+\\.\\d+)')).toEqual([limits.pdfRenderScale]);
    expect(one(rules, 'var pdfMaxRenderSide = (\\d+)')).toEqual([limits.pdfMaxRenderSide]);
    expect(one(rules, 'var pdfJpegQuality = (\\d+\\.\\d+)')).toEqual([limits.pdfJpegQuality]);
  });

  it('US-25 AC43: the Swift Lp(a) units equal LPA_UNITS, in order', () => {
    const m = /^[ \t]*static let lpaUnits = \[(.*)\][ \t]*$/m.exec(swiftSource('RecordStore+Units.swift'));
    expect(m, 'RecordStore+Units.swift: static let lpaUnits').not.toBeNull();
    expect(JSON.parse(`[${m![1]}]`)).toEqual(generate().lpaUnits);
  });

  it('the Swift palette equals metric-tint.ts, light and dark', () => {
    const swift = swiftSource('MetricChart.swift');
    const drawn = (line: RegExp) => [...(line.exec(swift)?.[1] ?? '').matchAll(/Color\(light: 0x([0-9A-F]{6}), dark: 0x([0-9A-F]{6})\)/g)].map((m) => [`#${m[1]}`, `#${m[2]}`]);
    const tints = (key: string) => drawn(new RegExp(`^[ \\t]*${key}: \\[(.*)\\],[ \\t]*$`, 'm'));
    const both = (metric: string) => [METRIC_TINT[metric], METRIC_TINT_DARK[metric]];
    const { blood_pressure: _systolic, diastolic_bp: _diastolic, ...rest } = METRIC_TINT;
    for (const metric of Object.keys(rest)) expect(tints(`"${metric}"`), metric).toEqual([both(metric)]);
    expect(tints('MyData\\.bloodPressure'), 'blood pressure').toEqual([both('blood_pressure'), both('diastolic_bp')]);
    expect(tints('"psa"'), 'the lab slate').toEqual([[LAB_TINT, LAB_TINT_DARK]]);
    expect(drawn(/static let markerColor = (.*)/), 'a medicine change').toEqual([[MARKER_TINT.light, MARKER_TINT.dark]]);
    expect(Object.keys(METRIC_TINT_DARK)).toEqual(Object.keys(METRIC_TINT));
  });

  // US-25 AC55: CI runs no Swift, so each Swift copy is read from its source here too.
  describe('US-25 AC55: the Swift copies of words and orders the web also holds', () => {
    const table = generate();
    const match = (file: string, re: RegExp) => {
      const m = re.exec(swiftSource(file));
      expect(m, `${file}: ${re}`).not.toBeNull();
      return m!;
    };

    it('the table holds what the web and health-core say today', () => {
      expect(table.topicIds[0]).toBe('weight');
      expect(table.syncWords).toEqual({ saving: 'Saving to {provider}\u2026', synced: 'Synced to {provider}', notSynced: 'Not synced yet.' });
      expect(table.chatDeleted).toBe('Your chat history was deleted.');
    });

    it('HealthTopic\'s cases are the topic ids, in order; its "Upload labs" headings are UPLOAD_LABS_PLACEMENTS', () => {
      const cases = match('MyData/TopicPlan.swift', /enum HealthTopic: [^{]*\{\n\s*case ([\w, ]+)\n/)[1].split(', ');
      expect(cases).toEqual(table.topicIds);
      const upload = match('MyData/TopicPlan.swift', /var uploadLabsEvent: Analytics\.Event\? \{\n([\s\S]*?)\n\s*default: nil/)[1];
      const placed = [...upload.matchAll(/case \.(\w+): \.uploadLabs\w+/g)].map((m) => m[1]);
      expect(cases.filter((c) => placed.includes(c))).toEqual(table.uploadLabsPlacements);
      expect(placed).toHaveLength(table.uploadLabsPlacements.length);
    });

    it('SyncStatusText\'s headlines are the web\'s three save words', () => {
      const headline = (status: string) => match('Sync/SyncStatusText.swift', new RegExp(`^\\s*case \\.${status}: "(.*)"$`, 'm'))[1].replace('\\(provider.label)', '{provider}');
      expect({ saving: headline('saving'), synced: headline('synced'), notSynced: headline('problem') }).toEqual(table.syncWords);
    });

    it('US-09 AC76: the iPhone\'s sign-in and not-reached words are sync-words.ts\' with "this iPhone"', () => {
      expect(table.syncProblemWords).toEqual({
        signInAgain: 'Sign in to {provider} again',
        signInDetail: 'Sign in again to keep syncing.',
        notReached: '{provider} could not be reached. Your changes are on this iPhone, and go up when it answers.',
      });
      const named = (s: string) => s.replace('\\(provider.label)', '{provider}');
      for (const file of ['Sync/SyncView.swift', 'App/WelcomeView.swift']) {
        expect(named(match(file, /Label\("(Sign in to [^"]*)", systemImage: "person\.badge\.key"\)/)[1]), file).toBe(table.syncProblemWords.signInAgain);
      }
      expect(match('Sync/OAuthClient.swift', /case \.signInAgain: "(.*)"$/m)[1]).toBe(table.syncProblemWords.signInDetail);
      expect(named(match('Sync/SyncProblem.swift', /case \.unreachable: "(.*)"$/m)[1])).toBe(table.syncProblemWords.notReached);
    });

    it('ChatEdits.moved is RECORD_CHANGED_SINCE_ASKED; EraseText\'s chat line is the chat step\'s', () => {
      expect(match('Chat/ChatEdits.swift', /^\s*static let moved = "(.*)"$/m)[1]).toBe(table.recordChangedSinceAsked);
      expect(match('MyData/EraseText.swift', /if chatErased \{ text \+= " (.*)" \}/)[1]).toBe(table.chatDeleted);
      expect(match('MyData/EraseText.swift', /\(chatErased \? " (.*)" : ""\)/)[1]).toBe(table.chatDeleted);
    });

    it('US-52 AC28: ChatLimits holds the question cap, the history count and the cut notice', () => {
      expect(table.chat.cutNotice).toBe('Your message was cut at 8,000 characters.');
      expect(match('Chat/ChatLimits.swift', /^\s*static let maxChars = (\d+)$/m)[1]).toBe(String(table.chat.questionChars));
      expect(match('Chat/ChatLimits.swift', /^\s*static let maxHistoryMessages = (\d+)$/m)[1]).toBe(String(table.chat.historyMessages));
      expect(match('Chat/ChatLimits.swift', /^\s*static let cutNotice = "(.*)"$/m)[1]).toBe(table.chat.cutNotice);
      expect(table.chat.cuts.map((c) => c.kept)).toEqual(['abc', 'abc', 'ab', 'ab', 'ab\u{1F600}', '', 'e', '']);
    });

    it('US-83 AC5 pins both sets of welcome examples and all three ticks to Swift', () => {
      const { si, conventional, steps, numbers, record, privacy } = table.welcomeWords;
      expect([numbers, record, privacy].every(Boolean)).toBe(true);
      for (const rows of [si, conventional, steps]) expect(rows).toHaveLength(3);
      expect(si.map(row => row.label)).toEqual(conventional.map(row => row.label));
      expect(steps).toEqual([si[1].label, 'Cholesterol', si[0].label]);
    });

    it('US-83 AC5 pins the entry sheets and questions to the Swift literals', () => {
      const sheets = ['ValueEntrySheet', 'BloodPressureSheet'].map(name => swiftSource(name + '.swift')).join('\n')
        .replace('\\(current) \\(unit)', '{value} {unit}').replace('\\(DayText.short($0.day))', '{day}');
      const questions = ['OnboardingView', 'OnboardingPage', 'OnboardingSteps'].map(name => swiftSource('Onboarding/' + name + '.swift')).join('\n')
        .replace('\\(index + 1) of \\(OnboardingStep.questions.count)', '{index} of {count}') + swiftSource('MyData.swift');
      for (const word of Object.values(table.entryWords)) expect(sheets.includes('"' + word + '"'), word).toBe(true);
      for (const word of Object.values(table.questionWords)) expect(questions.includes('"' + word + '"'), word).toBe(true);
    });

    it('US-83 AC5: the screening words and guide questions are the iPhone\'s', () => {
      const sheet = ['MyData/RecordScreeningTestView', 'MyData/ScreeningSheet', 'MyData/FormFieldRow', 'App/SheetClosed'].map((name) => swiftSource(`${name}.swift`)).join('\n');
      for (const word of Object.values(table.screeningWords)) expect(sheet.includes(`"${word}"`), word).toBe(true);
      const said = [...swiftSource('ScreeningInfoCard.swift').matchAll(/static let (\w+) = "(.*)"/g)].map(([, id, words]) => [id, words]);
      expect(SCREENING_GUIDES).toEqual(Object.fromEntries(said));
    });

    it('US-83 AC5: the supplement words are the iPhone\'s', () => {
      const sheet = swiftSource('SupplementSheet.swift').replace(/\\\((?:row\.)?name\)/g, '{name}').replace(/\\u\{(201[CD])\}/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
      for (const word of Object.values(table.supplementWords)) expect(sheet.includes(`"${word}"`), word).toBe(true);
    });

    it('US-83 AC5: the words of Add blood test are the iPhone\'s', () => {
      const sheet = swiftSource('AddBloodTestSheet.swift').replace('\\(answer.query)', '{name}').replace(/\\u\{(201[CD])\}/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
      for (const word of Object.values(table.bloodTestWords)) expect(sheet.includes(`"${word}"`), word).toBe(true);
    });

    it('US-83 AC4: the words of a value\'s card and chart are the iPhone\'s', () => {
      const { ranges, previous, ...words } = table.chartWords;
      const said = ['DayText', 'MetricDetailView', 'PageHeadline', 'MetricChart'].map((name) => swiftSource(`${name}.swift`)).join('\n');
      for (const word of Object.values(words)) expect(said.includes(`"${word}"`), word).toBe(true);
      expect(match('ValueRow.swift', /previous\.map \{ "(.*?)"\.filled\(\["value": \$0\]\)/)[1]).toBe(previous);
      const letters = Object.fromEntries([...swiftSource('ChartRange.swift').matchAll(/(\w+) = "(\w+)"/g)].map(([, name, range]) => [name, range]));
      const spoken = [...swiftSource('ChartRange.swift').matchAll(/case \.(\w+): "(.*)"/g)].map(([, name, word]) => [letters[name], word]);
      expect(ranges).toEqual(Object.fromEntries(spoken));
    });

    it('US-83 AC4: a grouped card names its category in the iPhone\'s words', () => {
      expect(swiftSource('Plan/PlanCardView.swift')).toContain('Text(card.category.replacingOccurrences(of: "_", with: " ").capitalized)');
      expect(['blood_pressure', 'nutrition'].map(categoryWords)).toEqual(['Blood Pressure', 'Nutrition']);
    });

    it('US-83 AC4: the documents\' headings and a missing day are the iPhone\'s', () => {
      const { scans, others, noDate } = table.documentWords;
      expect(match('SectionTitle.swift', /func scanResults\(\) -> Self \{ Self\(title: "(.*?)"/)[1]).toBe(scans);
      expect(match('SectionTitle.swift', /func documents\(\) -> Self \{ Self\(title: "(.*?)"/)[1]).toBe(others);
      expect(match('MyData.swift', /var dayText: String \{ day\.map .* \?\? "(.*)" \}/)[1]).toBe(noDate);
    });

    it('US-83 AC4: a drawing and its steps are spoken as on the iPhone', () => {
      const { step, showStep, paused } = table.figureWords;
      expect(match('Library/LibraryBlocks.swift', /accessibilityLabel\("(Step .*?)"\.filled/)[1]).toBe(step);
      expect(match('Library/LibraryBlocks.swift', /accessibilityHint\("(.*illustration)"\)/)[1]).toBe(showStep.replace(' ', 's '));
      expect(match('Library/FigurePlayback.swift', /accessibilityValue\(playback == \.paused\(run: playback\.run\) \? "(.*)" : ""\)/)[1]).toBe(paused);
    });

    it('US-83 AC5: the medicine words are the iPhone\'s', () => {
      const { statuses, record, change, ...words } = table.medicineWords;
      const hints = [record, change].map((order) => order.replace(' ', 's '));
      expect(match('MyData/MedicationsSection.swift', /accessibilityHint\(row\.summary == nil \? "(.*)" : "(.*)"\)/).slice(1)).toEqual(hints);
      const sheet = swiftSource('MedicationsSection.swift');
      for (const word of Object.values(words)) expect(sheet.includes(`"${word}"`), word).toBe(true);
      const said = [...swiftSource('MyData.swift').matchAll(/case \.(notTaking|taking|notTolerated): "(.*)"/g)].map(([, status, label]) => [status, label]);
      expect(statuses).toEqual(Object.fromEntries(said));
    });

    it('US-83 AC5: where the record is kept is said in the iPhone\'s words, with "iPhone" for "phone"', () => {
      const phones = (words: string) => words.replace('this phone', 'this iPhone');
      expect(match('Sync/SyncStatusText.swift', /guard let provider else \{ return "(.*)" \}/)[1]).toBe(phones(table.phoneWords.place));
      expect(match('Sync/SyncStatusText.swift', /return "(Saved only on this iPhone[^."]*\.) Connect Dropbox/)[1]).toBe(phones(table.phoneWords.placeDetail));
    });

    it('US-83 AC9: Android explains what happens to unused apps', () => {
      expect(table.reminderWords.unused).toContain('a few months');
      expect(table.reminderWords.unused).toContain('Settings');
      expect(table.reminderWords.openSettings).toBe('Open Settings');
    });

    it('US-83 AC9: the reminder words follow the iPhone', () => {
      const { toggle, settings, detail, sender, body } = table.reminderWords;
      const section = 'Reminders/RemindersSection.swift';
      expect(match(section, /Toggle\("(.*?)"/)[1]).toBe(toggle);
      expect(match(section, /openSettings: Button\("(.*?)"/)[1]).toBe(settings.replace('Android', 'iPhone'));
      expect(match(section, /Text\("(Worked out.*?)"/)[1]).toBe(detail.replace('this phone', 'this iPhone'));
      expect(match('Reminders/ReminderScheduler.swift', /content.title = "(.*?)"/)[1]).toBe(sender);
      expect(match('Reminders/ReminderScheduler.swift', /content.body = "(.*?)"/)[1]).toBe(body);
    });

    it('US-83 AC8: the erase words the iPhone says too are EraseText\'s, with "iPhone" for "phone"', () => {
      const { title, confirmTitle, confirmDetail, confirm, damaged, notRead } = table.eraseWords;
      const said = (name: string) => match('MyData/EraseText.swift', new RegExp(`static let ${name} = "(.*?)"`))[1];
      const phones = (words: string) => words.replace(/this phone/g, 'this iPhone');
      expect({ title, confirmTitle, confirmDetail, confirm }).toEqual({ title: said('title'), confirmTitle: said('finalTitle'), confirmDetail: said('finalMessage'), confirm: said('deleteButton') });
      expect(phones(notRead)).toBe(said('unreadable') + said('deleteTheApp'));
      expect(`${phones(damaged)} Copies in a cloud account may return if you reconnect.`).toBe(said('confirmLocal'));
    });

    it('US-03 AC14: BloodPressureSheet.pressureOrder is PRESSURE_ORDER', () => {
      expect(match('MyData/BloodPressureSheet.swift', /^\s*static let pressureOrder = "(.*)"$/m)[1]).toBe(table.pressureOrder);
    });
  });
});

// The Swift table's digest covers its original keys. Pack the additional phone rows separately.
it('US-83 AC6, AC21, AC23, AC60: both cloud pages use the iPhone’s words', async () => {
  const provider = 'Dropbox';
  const line = (file: string, prefix: string, both = false) => {
    const source = swiftSource(file.includes('/') ? file : `Sync/${file}.swift`);
    const found = source.split('"').find(text => text.startsWith(prefix));
    if (!found) throw new Error(prefix);
    const text = both ? found : found.replace(' or Google Drive', '');
    return text.split('\\(provider.label)').join(provider).split('this iPhone').join(PLACE.android)
      .split('This iPhone').join('This phone');
  };
  const page = (prefix: string) => line('SyncView', prefix);
  const status = (prefix: string) => line('SyncStatusText', prefix);
  const diagram = (prefix: string) => line('SyncDiagram', prefix);
  const welcome = (prefix: string) => line('App/WelcomeView.swift', prefix);
  const problem = (prefix: string) => line('SyncProblem', prefix);
  const folder = line('CloudProvider', 'Dropbox ›');
  const erase = (prefix: string) => line('MyData/EraseText.swift', prefix).split('\\n').join('\n');
  const website = {
    erased: erase(' Any website chat history in \\(provider.label) is'),
    unreadable: erase(" The website's chat history"),
    unreachable: erase(' Your website conversations'),
  };
  const outcomes: Record<string, string> = {};
  for (const chat of [true, false]) {
    const done = chat ? erase('Your health record, chat') : erase('Your health record and reminders');
    const local = chat ? erase(' Your chat history and reminders') : erase(' Your reminders are');
    for (const [where, words] of Object.entries(website)) {
      outcomes[`done/${chat}/${where}`] = done + words + erase(' Your other devices');
      outcomes[`waiting/${chat}/${where}`] = erase('Your record is erased on this iPhone, but the') + local + words;
      outcomes[`refused/${chat}/${where}`] = erase('Your record is erased on this iPhone, but \\(') + local + words;
    }
  }
  const backup = (prefix: string, both = false) => line('Onboarding/CloudPrompt.swift', prefix, both);
  const review = swiftSource('App/ReviewPrompt.swift');
  const words = {
    backupTitle: backup('Back up your record'), backupDetail: backup('Your record is only'),
    backUp: /Button\("([^"]+)", action: backUp/.exec(swiftSource('Onboarding/CloudPrompt.swift'))![1], notNow: backup('Not now'),
    backupSaves: String(tour().saves), reviewDays: /days.count >= (\d+)/.exec(review)![1],
    reviewSeconds: /pause = Duration\.seconds\((\d+)\)/.exec(review)![1],
    backupSeconds: /offer.waiting[\s\S]*?sleep\(for: .seconds\((\d+)\)/.exec(swiftSource('App/RootView.swift'))![1],
    title: page('Sync'), existing: welcome('I already'), record: welcome('Your record'),
    choose: welcome('Choose the cloud'), opening: welcome('Opening your'), retry: welcome('Try again'),
    onPhone: PHONE_WORDS.place, invite: status('Connect Dropbox'), connecting: status('Connecting to'),
    saving: SAVING_TO(provider), synced: SYNCED_TO(provider), problem: NOT_SYNCED, disconnecting: status('Disconnecting'),
    sending: status('Your changes are'), failed: status("Couldn't connect"), again: SIGN_IN_AGAIN(provider),
    'sign-in': problem('\\(provider.label) needs'), 'too-new': problem('A newer version'),
    'storage-full': problem('Your \\(provider.label) is full'), busy: problem('Changes kept'),
    unreachable: `${NOT_REACHED(provider)}. ${CHANGES_WAIT_ON(PLACE.android)}`,
    about: page('What sync does'), explanation: page('Sync keeps'), connect: page('Connect \\(provider.label)'),
    saves: page('Saves to').replace('\\(provider.folder)', folder),
    consent: page('You sign in').split(' To add')[0].replace(" or Google's", ''),
    phone: diagram('This iPhone'), website: diagram('The website'), cloud: diagram('Your cloud'),
    picture: diagram('Your record moves'), connected: page('Connected to'), provider, folder, location: page('Folder'),
    privacy: page('The website and'), now: page('Sync now'), reads: page('The app reads'),
    disconnect: page('Disconnect from').replace(/\?$/, ''), question: page('Disconnect from'),
    stays: page('Your record stays'), yes: page('Disconnect from').split(' ')[0], cancel: page('Cancel'),
    unsent: erase('Your record is erased on this iPhone, but the'),
    nothingCopied: page('\\(provider.label) could not be reached, so changes'),
    disconnectFailed: status("Couldn't disconnect"), notErased: line('MyData/EraseText.swift', 'Your record in \\(provider.label) was not erased. Disconnect'),
    deleteCloud: erase('This deletes your health') + erase(' It also erases your') +
      erase('\\n\\nA value another') + erase('\\n\\nThis cannot reach').replace('\\(history)', erase(" \\($0.label)'s version").replace('\\($0.label)', provider)),
    earlier: status('Kept on this iPhone').replace('\\(earlier.label)', provider),
    deleteEarlier: erase(" Your record's copy").split('\\(earlier.label)').join(provider),
    damagedCloud: erase("This app can't read"),
    'unreachable/erase': erase('\\(provider.label) could not be reached'),
    websiteDeleted: erase(' Any website chat history in \\(provider.label) was'),
    emailReminder: 'To stop email reminders, use the unsubscribe link in the email.',
    healthDays: APPLE_HEALTH_WARNING.unreached,
    'incomplete/erase': 'The erase started, but the app could not confirm every copy. Sync with Dropbox and check again.',
    'unknown/erase': 'The app could not confirm what was deleted. Sync with Dropbox and try again.',
    ...outcomes,
    last: page('Last synced').split('\\(')[0], kept: status('Saved in your'),
  };
  expect(JSON.stringify(words)).not.toMatch(/Google|iPhone|\\\(/);
  const drive = line('CloudProvider', 'Google Drive');
  const driveFolder = line('CloudProvider', 'Google Drive ›');
  const consent = line('SyncView', 'You sign in', true);
  const variants: Record<string, string> = {
    signingIn: line('ConnectCloudButton', 'Signing in'),
    'both.backupDetail': backup('Your record is only', true),
    'both.invite': line('SyncStatusText', 'Connect Dropbox', true),
    'both.explanation': line('SyncView', 'Sync keeps', true),
    'both.picture': line('SyncDiagram', 'Your record moves', true),
    'both.consent': consent.split(' To add')[0],
    'both.consentUploads': consent,
  };
  for (const [key, value] of Object.entries(words)) {
    if (!value.includes(provider)) continue;
    variants[`google-drive.${key}`] = key === 'consent'
      ? variants['both.consent'].replace("Dropbox's or ", '')
      : value.split(folder).join(driveFolder).split(provider).join(drive);
  }
  expect(variants['both.consent']).not.toContain('Upload labs');
  expect(variants['both.consentUploads']).toContain('Upload labs');
  expect(variants['google-drive.connect']).toBe('Connect Google Drive');
  expect(Object.values(variants).filter(text => text.includes('Dropbox') && !text.includes('Google'))).toEqual([]);
  Object.assign(words, variants);
  await expect(`${JSON.stringify(words, null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/sync-page.json');
});

it('US-84: a citation keeps one level of balanced parentheses in its address', () => {
  const table = JSON.parse(readFileSync(join(__dirname, '__fixtures__/shared-chat.json'), 'utf8'));
  const token = new RegExp(table.links.token);
  const rows = JSON.parse(readFileSync(join(__dirname, '__fixtures__/chat-link-cases.json'), 'utf8'));
  for (const row of rows) {
    if (row.shown) {
      const match = token.exec(row.text);
      expect(match?.[2]).toBe(row.ios[0]);
      expect(row.text.replace(token, '$1')).toBe(row.shown);
    }
  }
  expect(token.exec('[Source](https://example.org/a(b(c)))')?.[2]).toBeUndefined();
});

it('US-84: the shared chat table matches the phone request, chat screen and refusal words', () => {
  const table = JSON.parse(readFileSync(join(__dirname, '__fixtures__/shared-chat.json'), 'utf8'));
  const client = swiftSource('Chat/ChatClient.swift');
  const keys = /static let contextKeys: Set<String> = \[([^\]]+)\]/.exec(client)![1];
  expect(table.keys).toEqual([...keys.matchAll(/"(\w+)"/g)].map(m => m[1]));
  expect(table.historyMessages).toBe(MAX_HISTORY_MESSAGES);
  expect(client).toContain('maxContextBytes = 512 * 1024');
  expect(table.contextBytes).toBe(512 * 1024);
  const routes = readCode(join(__dirname, '../../../app/lib/app-routes.server.ts'));
  expect(routes).toContain('export const APP_CHAT_BODY_CAP = 2 * 1024 * 1024;');
  expect(table.bodyBytes).toBe(2 * 1024 * 1024);
  const gate = readCode(join(__dirname, '../../../app/lib/app-gate.server.ts'));
  const unsigned = /const unauthorized = .*?refuse\(401, reason, '([^']+)'/.exec(gate)![1];
  expect(table.words.NewKeyNextTap).toBe(unsigned + ' Please try again.');
  const phone = ['ChatClient', 'ChatModels', 'ChatView', 'AppAttestClient', 'AIConsent', 'ChatHistoryList',
    'ChatHistoryStore', 'ChatLimits', 'ChatTranscript', 'ChatBubble', 'ChatFollow', 'ChatEdits'].map(file =>
    swiftSource('Chat/' + file + '.swift')).join('\n').replace(/\\\(subject\)/g, 'The chat');
  for (const [key, sentence] of Object.entries(table.words)) {
    if (key === 'sharing') expect(swiftSource('Chat/AIConsent.swift')).toContain(`static let chatSharing = "${String(sentence).replace('this phone', 'this iPhone')}"`);
    else if (['education', 'doctor', 'note'].includes(key)) expect(swiftSource('App/EducationNote.swift')).toContain(`"${sentence}"`);
    else if (['menu', 'delete'].includes(key)) expect(sentence).toBe(key[0].toUpperCase() + key.slice(1));
    else if (key === 'chatPending') expect(swiftSource('MyData/EraseText.swift')).toContain(String(sentence).replace('this phone', 'this iPhone'));
    else if (key !== 'CannotProvePhone' && key !== 'NewKeyNextTap') expect(gate + phone).toContain(sentence);
  }
});

it('US-83 AC20: upload consent follows the five phone paragraphs in order', () => {
  const { uploadConsent } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/shared-chat.json'), 'utf8'));
  const swift = swiftSource('Chat/AIConsent.swift');
  const lab = swift.slice(swift.indexOf('} else {'), swift.indexOf('Button(action: agree)'));
  const sheet = swiftSource('LabUpload/LabUploadSheet.swift');
  expect(uploadConsent).not.toHaveProperty('connected');
  expect(uploadConsent.label).toBe(UPLOAD_LABS_LABEL);
  expect(uploadConsent.unsupportedReview).toBe(UPLOAD_TEXT.unsupportedReview);
  for (const key of ['label', 'close', 'withdraw', 'sources', 'files', 'photos', 'scan', 'failure', 'again']) {
    expect(sheet).toContain(`"${uploadConsent[key]}"`);
  }
  expect(uploadConsent.paragraphs).toHaveLength(5);
  expect(uploadConsent.paragraphs).toEqual([...lab.matchAll(/Text\("([^"]+)"\)/g)].map(m => m[1].split('this iPhone').join('this phone')));
  expect(swift).toContain(` : "${uploadConsent.title}"`);
  expect(swift).toContain(`Text("${uploadConsent.agree}")`);
});

it('US-83 AC67: upload pictures and source rows follow the phone', () => {
  const { uploadConsent: words } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/shared-chat.json'), 'utf8'));
  const picture = swiftSource('LabUpload/LabUploadExplainer.swift').split('\\n').join('\n');
  for (const key of ['aboutUpload', 'reportCaption', 'recordCaption', 'chip1', 'chip2', 'chip3'])
    expect(picture).toContain(`"${words[key]}"`);
  const sheet = swiftSource('LabUpload/LabUploadSheet.swift').replace(', ZIP or folder', ' or ZIP');
  for (const key of ['filesDetail', 'photosDetail', 'scanDetail']) expect(sheet).toContain(`detail: "${words[key]}"`);
});

it('US-83 AC50–52: folder bounds and upload words follow the phone', () => {
  const { uploadConsent: words } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/shared-chat.json'), 'utf8'));
  const reader = swiftSource('LabUpload/LabFileReader.swift');
  expect(reader.split('_').join('')).toContain(`maxFolderEntries = ${words.folderEntries}`);
  for (const key of ['folderTooBig', 'folderTooLarge', 'folderEmpty', 'empty']) expect(reader).toContain(words[key]);
  expect(swiftSource('LabUpload/LabUploadPicks.swift')).toContain(words.scanName);
  expect(words.scanSteps).toEqual([[2000, 0.65], [2000, 0.5], [1600, 0.5]]);
  const steps = words.scanSteps.map(([side, quality]: number[]) => `(${side}, ${quality})`).join(', ');
  expect(swiftSource('LabUpload/LabUploadPicks.swift')).toContain(`[${steps}]`);
  expect(words.done).toBe(UPLOAD_TEXT.done);
  expect(words.truncated).toBe(FILE_NOTICE_TEXT.truncated);
  expect(words.tooLarge).toBe(FILE_NOTICE_TEXT.tooLarge);
  for (const key of ['folder', 'another', 'locked', 'pageLimit', 'tooManyPages'] as const) expect(words[key]).toBe(UPLOAD_TEXT[key]);
});
