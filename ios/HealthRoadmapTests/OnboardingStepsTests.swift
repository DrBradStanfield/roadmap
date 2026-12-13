import XCTest
@testable import HealthRoadmap

/// US-54: which questions a record needs, where the flow starts and resumes, and
/// what Apple Health's sex and date of birth become.
final class OnboardingStepsTests: XCTestCase {
    private func profile(sex: String? = nil, year: Int? = nil, month: Int? = nil, height: String? = nil) -> MyData.Profile {
        MyData.Profile(sex: sex, birthYear: year, birthMonth: month, height: height, heightUnit: "cm", feetInches: nil)
    }

    func testRecordWithSexBirthAndHeightSkipsTheFlow_AC1() {
        XCTAssertFalse(OnboardingSteps.needsFlow(profile(sex: "female", year: 1980, month: 3, height: "165")))
        XCTAssertTrue(OnboardingSteps.needsFlow(profile()))
        XCTAssertTrue(OnboardingSteps.needsFlow(profile(sex: "male", height: "180")), "no birth year")
        XCTAssertTrue(OnboardingSteps.needsFlow(profile(sex: "male", year: 1970)), "no height")
    }

    /// US-54 AC11: the web's two birth checks. A record whose birth year is before 1900, or whose birth
    /// month is after this one (in the zone furthest ahead), does not hold a birth: the flow asks it again,
    /// the page says why in the engine's words, and a restart never offers it back.
    func testABirthTheWebWouldNotKeepIsAskedAgain_US54_AC11() throws {
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-10-26T00:00:00Z"))
        let early = profile(sex: "female", year: 1899, month: 5, height: "165")
        let future = profile(sex: "female", year: 2026, month: 11, height: "165")
        let nextYear = profile(sex: "female", year: 2027, height: "165")
        let kept = profile(sex: "female", year: 2026, month: 10, height: "165")
        for record in [early, future, nextYear] {
            XCTAssertTrue(OnboardingSteps.needsFlow(record, now: now), "\(record)")
            XCTAssertEqual(OnboardingSteps.start(record, healthAsked: true, now: now), .birth, "\(record)")
            XCTAssertEqual(OnboardingSteps.supplied(fromHealth: [.birth], profile: record, weightDay: nil, now: now), [], "\(record)")
        }
        XCTAssertEqual(OnboardingSteps.birthFault(early, now: now), "Birth year must be after 1900.")
        XCTAssertEqual(OnboardingSteps.birthFault(future, now: now), "Your birth month cannot be in the future.")
        XCTAssertEqual(OnboardingSteps.birthFault(nextYear, now: now), "Birth year cannot be in the future.", "the engine's words for a later year")
        XCTAssertEqual(OnboardingSteps.next(after: .sex, profile: early, onlyMissing: true), .birth, "after a connect too")
        XCTAssertFalse(OnboardingSteps.needsFlow(kept, now: now))
        XCTAssertNil(OnboardingSteps.birthFault(kept, now: now))
        XCTAssertFalse(OnboardingSteps.needsFlow(profile(sex: "female", year: 1900, height: "165"), now: now), "1900 is kept")
        let novemberAtUTC14 = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-10-31T10:00:00Z"))
        XCTAssertNil(OnboardingSteps.birthFault(future, now: novemberAtUTC14), "November has begun at UTC+14")
        var answers = OnboardingView.Answers()
        (answers.birthYear, answers.birthMonth, answers.birthAnswered) = (1980, 5, true)
        answers.forget(whatIsNotIn: early)
        XCTAssertFalse(answers.birthAnswered, "Continue waits for a birth chosen again")
        // The words follow the wheels: the stored birth's fault while they stand in for it, none once they
        // hold an answer (Apple Health's birth after a connect, or a wheel moved).
        XCTAssertEqual(answers.birthFault(stored: early, now: now), "Birth year must be after 1900.")
        (answers.birthYear, answers.birthMonth, answers.birthAnswered) = (1975, 4, true) // prefill(from: Health)
        XCTAssertNil(answers.birthFault(stored: early, now: now))
        XCTAssertNil(OnboardingView.Answers().birthFault(stored: kept, now: now), "a kept birth has no words")
    }

    /// An erase on any device raises the record's erase count; with the answers gone,
    /// the questions come back. A higher count with the answers still there does not.
    func testAnEraseAnywhereBringsTheQuestionsBack_AC7() {
        XCTAssertTrue(OnboardingSteps.erasedSince(0, epoch: 1, profile: profile()))
        XCTAssertFalse(OnboardingSteps.erasedSince(1, epoch: 1, profile: profile()), "the erase already answered")
        XCTAssertFalse(OnboardingSteps.erasedSince(0, epoch: nil, profile: profile()), "an older engine")
        XCTAssertFalse(OnboardingSteps.erasedSince(0, epoch: 2, profile: profile(sex: "male", year: 1980, height: "180")), "answers already back")
    }

    func testFirstRunStartsAtAppleHealth_AC1() {
        XCTAssertEqual(OnboardingSteps.start(profile(), healthAsked: false), .health)
    }

    func testResumeStartsAtTheFirstUnansweredQuestion_AC7() {
        XCTAssertEqual(OnboardingSteps.start(profile(), healthAsked: true), .sex)
        XCTAssertEqual(OnboardingSteps.start(profile(sex: "female"), healthAsked: true), .birth)
        XCTAssertEqual(OnboardingSteps.start(profile(sex: "female", year: 1980), healthAsked: true), .height)
        XCTAssertEqual(OnboardingSteps.start(profile(sex: "female", year: 1980, height: "165"), healthAsked: true), .weight)
    }

    func testTheFullFlowGoesThroughEveryStep_AC1() {
        var step = OnboardingStep.health
        var seen = [step]
        while let next = OnboardingSteps.next(after: step, profile: profile(), onlyMissing: false) {
            seen.append(next)
            step = next
        }
        XCTAssertEqual(seen, [.health, .sex, .birth, .height, .weight])
    }

    func testAfterAConnectOnlyMissingQuestionsAreAsked_AC2() {
        let cloud = profile(sex: "male", height: "180")
        XCTAssertEqual(OnboardingSteps.next(after: .health, profile: cloud, onlyMissing: true), .birth)
        XCTAssertEqual(OnboardingSteps.next(after: .birth, profile: cloud, onlyMissing: true), .weight)
        XCTAssertNil(OnboardingSteps.next(after: .birth, profile: cloud, hasWeight: true, onlyMissing: true), "a weight in the record is not asked again")
        XCTAssertNil(OnboardingSteps.next(after: .weight, profile: cloud, onlyMissing: true))
        XCTAssertEqual(OnboardingSteps.next(after: .height, profile: profile(), hasWeight: true, onlyMissing: false), .weight, "a new user is offered weight")
    }

    func testANewRecordTakesThePhonesRegionUnits_AC6() async {
        XCTAssertEqual(OnboardingSteps.regionUnits(hasValues: false, onlyMissing: false, current: "si", engine: "conventional"), "conventional")
        XCTAssertEqual(OnboardingSteps.regionUnits(hasValues: false, onlyMissing: false, current: "conventional", engine: "si"), "si")
        XCTAssertNil(OnboardingSteps.regionUnits(hasValues: false, onlyMissing: false, current: "si", engine: nil), "no answer: nothing written")
        XCTAssertNil(OnboardingSteps.regionUnits(hasValues: false, onlyMissing: false, current: "si", engine: "si"), "already right: nothing written")
    }

    /// US-05 AC5 with AC6: a phone in Puerto Rico (English or Spanish) or Myanmar starts a
    /// new record in US units, as the web does, by the real engine's `detectUnitSystem`;
    /// New Zealand stays metric, a US phone abroad keeps the US system, and a measurement
    /// system chosen in Settings still wins.
    func testATerritoryOrMyanmarPhoneStartsInUSUnitsAsOnTheWeb_AC6() throws {
        func units(_ id: String, _ zone: String) throws -> String {
            let locale = Locale(identifier: id)
            let engineUnits = try engine.blocking { try $0.regionUnits(locale: locale, timeZone: TimeZone(identifier: zone)!) }
            return OnboardingSteps.regionUnits(hasValues: false, onlyMissing: false, current: "si", engine: engineUnits) ?? "si"
        }
        XCTAssertEqual(try units("en_PR", "America/Puerto_Rico"), "conventional")
        XCTAssertEqual(try units("es_PR", "America/Puerto_Rico"), "conventional")
        XCTAssertEqual(try units("en_GU", "Pacific/Guam"), "conventional")
        XCTAssertEqual(try units("my_MM", "Asia/Yangon"), "conventional", "Myanmar, as on the web")
        XCTAssertEqual(try units("en_NZ", "Pacific/Auckland"), "si", "another region is unchanged")
        XCTAssertEqual(try units("en_US", "Pacific/Auckland"), "conventional", "a US phone abroad keeps the US system, as before")
        XCTAssertEqual(try units("en-US-u-ms-metric", "America/New_York"), "si", "metric chosen in Settings wins")
    }

    /// US-05 AC7: the engine reads the region from the phone's full tag, so 24-hour time
    /// (`hc-h23`) leaves a US phone in US units, and Settings' Region (`rg`) is the region.
    func testTheEngineReadsTheRegionFromTheFullTag_US05_AC7() throws {
        func engineUnits(_ id: String, _ zone: String) throws -> String? {
            try newRecordUnits(engine, locale: Locale(identifier: id), timeZone: TimeZone(identifier: zone)!)
        }
        XCTAssertEqual(try engineUnits("en_US@hours=h23", "America/Chicago"), "conventional")
        XCTAssertEqual(try engineUnits("en_US", "America/Chicago"), "conventional")
        XCTAssertEqual(try engineUnits("en_GB@rg=uszzzz", "America/Denver"), "conventional")
        XCTAssertEqual(try engineUnits("en_US@rg=nzzzzz", "Pacific/Auckland"), "si")
        XCTAssertEqual(try engineUnits("en_NZ", "Pacific/Auckland"), "si")
    }

    /// US-05 AC8 rows: a tag, a time zone, the phone's starting units before AC8 (pinned from
    /// that build's results, never worked out here) and the web's region rule alone. The phone's
    /// measurement systems are Foundation's for each tag.
    private static let unitRows: [(id: String, zone: String, phone: String, web: String)] = [
        ("en-US", "America/New_York", "conventional", "conventional"), ("en-US", "Pacific/Auckland", "conventional", "si"),
        ("en-GB", "Europe/London", "si", "si"), ("en", "America/New_York", "conventional", "si"),
        ("es-419", "America/Mexico_City", "si", "si"), ("zh-Hant-TW", "Asia/Taipei", "si", "si"),
        ("sr-Latn-RS", "Europe/Belgrade", "si", "si"), ("en-GB-u-rg-uszzzz", "America/Denver", "conventional", "conventional"),
        ("en-GB-u-rg-uszzzz", "Europe/London", "conventional", "si"), ("en-US-POSIX", "America/Chicago", "conventional", "conventional"),
        ("fr-CA", "America/Toronto", "si", "si"), ("en-LR", "Africa/Monrovia", "conventional", "conventional"),
        ("my-MM", "Asia/Yangon", "conventional", "conventional"), ("en-US-u-ms-metric", "America/New_York", "si", "conventional"),
        ("en-GB-u-ms-ussystem", "Europe/London", "conventional", "si"),
    ]

    /// US-05 AC8: the phone's starting units come from the engine's `phoneUnitSystem` door and
    /// equal the pinned answers in every row, so no user's starting units change. The five rows
    /// where the phone differs from the web's region rule alone are pinned: an open question.
    func testThePhonesStartingUnitsAreTodaysThroughTheEngine_US05_AC8() throws {
        for row in Self.unitRows {
            let locale = Locale(identifier: row.id), timeZone = TimeZone(identifier: row.zone)!
            var components = Locale.Components(locale: locale)
            components.measurementSystem = nil
            let regionSystem = Locale(components: components).measurementSystem.identifier
            let door = try engine.blocking {
                try $0.doorPhoneUnitSystem(locale: locale.identifier(.bcp47), timeZone: row.zone, measurement: locale.measurementSystem.identifier, regionMeasurement: regionSystem)
            }
            XCTAssertEqual(door, row.phone, "\(row.id) \(row.zone): the door")
            XCTAssertEqual(try engine.blocking { try $0.regionUnits(locale: locale, timeZone: timeZone) }, row.phone, "\(row.id) \(row.zone)")
            XCTAssertEqual(try newRecordUnits(engine, locale: locale, timeZone: timeZone), row.web, "\(row.id) \(row.zone): the region rule")
        }
        XCTAssertEqual(Self.unitRows.filter { $0.phone != $0.web }.map { "\($0.id) \($0.zone)" },
                       ["en-US Pacific/Auckland", "en America/New_York", "en-GB-u-rg-uszzzz Europe/London",
                        "en-US-u-ms-metric America/New_York", "en-GB-u-ms-ussystem Europe/London"])
    }

    /// US-25 AC74 (was US-05 AC8's fallback): a broken engine without the door gives no starting units,
    /// so onboarding writes none and the record keeps the units it was made in; Swift reads no other answer.
    func testAnEngineWithoutTheDoorGivesNoStartingUnits_US25_AC74() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.phoneUnitSystem; return o; })(HealthEngine);"
        let broken = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        XCTAssertNil(try broken.blocking { try $0.doorPhoneUnitSystem(locale: "en-US", timeZone: "America/New_York", measurement: "ussystem", regionMeasurement: "ussystem") })
        for row in Self.unitRows {
            let locale = Locale(identifier: row.id), timeZone = TimeZone(identifier: row.zone)!
            let units = try broken.blocking { try $0.regionUnits(locale: locale, timeZone: timeZone) }
            XCTAssertNil(units, "\(row.id) \(row.zone)")
            XCTAssertNil(OnboardingSteps.regionUnits(hasValues: false, onlyMissing: false, current: "si", engine: units), "\(row.id) \(row.zone): nothing written")
        }
    }

    /// The units `newRecordJson` starts a record in for a region and time zone (health-core `detectUnitSystem`,
    /// the web's first-visit rule, US-05 AC5), read from the record it makes.
    private func newRecordUnits(_ engine: HealthEngine, locale: Locale, timeZone: TimeZone) throws -> String? {
        let record = try engine.blocking { try $0.newRecord(now: .now, deviceId: "region", locale: locale, timeZone: timeZone) }
        let file = try JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any]
        return (file?["profile"] as? [String: Any])?["unitSystem"] as? String
    }

    func testARecordWithValuesOrFromTheCloudKeepsItsUnits_AC6() async {
        XCTAssertNil(OnboardingSteps.regionUnits(hasValues: true, onlyMissing: false, current: "conventional", engine: "si"))
        XCTAssertNil(OnboardingSteps.regionUnits(hasValues: false, onlyMissing: true, current: "conventional", engine: "si"), "a web user's choice is never overwritten")
    }

    func testHealthSexOtherOrNotSetPreselectsNothing_AC3() {
        XCTAssertEqual(HealthCharacteristics(sex: "female").sex, "female")
        XCTAssertEqual(HealthCharacteristics(sex: "male").sex, "male")
        XCTAssertNil(HealthCharacteristics(sex: "other").sex)
        XCTAssertNil(HealthCharacteristics(sex: "notSet").sex)
        XCTAssertNil(HealthCharacteristics(sex: nil).sex)
    }

    func testHealthBirthKeepsMonthAndYearOnly_AC3() {
        let given = HealthCharacteristics(birth: DateComponents(year: 1978, month: 4, day: 23))
        XCTAssertEqual(given.birthYear, 1978)
        XCTAssertEqual(given.birthMonth, 4)
        XCTAssertFalse(String(describing: given).contains("23"), "the day of birth is not kept")
        XCTAssertNil(HealthCharacteristics(birth: DateComponents(year: 1978)).birthYear, "a year without a month is not used")
        XCTAssertNil(HealthCharacteristics(birth: nil).birthYear)
    }

    // US-54 AC6: the height and weight unit switches are for entry only. These run the
    // real engine's conversion (convertJson), as the screens do.
    private let engine = try! HealthEngine()
    private func convert(_ value: Double, _ metric: String, _ from: String, _ to: String) async -> UnitConversion? {
        try? await engine.convert(value, metric: metric, from: from, to: to)
    }

    /// A prefilled weight left alone saves nothing, however its unit is switched: Codex's
    /// 70 kg case and the adversary's 70.5 kg one.
    func testAPrefilledWeightSwitchedToLbAndBackSavesNothing_AC6() async {
        for recorded in [70.0, 70.5] {
            var weight = TypedAnswer(metric: "weight")
            await weight.show(recorded, recordUnits: "si", convert: convert)
            XCTAssertEqual(weight.text, String(format: "%.1f", recorded))
            await weight.switchUnits(toUS: true, recorded: recorded, recordUnits: "si", convert: convert)
            XCTAssertEqual(weight.text, recorded == 70 ? "154" : "155", "the record's weight in lb")
            let answer1 = await weight.saved(recordUnits: "si", convert: convert)
            XCTAssertNil(answer1, "in lb, untouched")
            await weight.switchUnits(toUS: false, recorded: recorded, recordUnits: "si", convert: convert)
            XCTAssertEqual(weight.text, String(format: "%.1f", recorded), "back in kg, re-read from the record, not from 154 lb")
            let answer2 = await weight.saved(recordUnits: "si", convert: convert)
            XCTAssertNil(answer2, "no weight row added")
        }
    }

    /// Codex (re-check): with a typed weight, lb then kg tapped before the lb conversion
    /// lands. The last tap wins: the late lb conversion never lands over kg.
    func testTheLastUnitTapWinsOverALateConversion_AC6() async {
        var box = TypedAnswer(metric: "weight")
        box.text = "80"
        box.edited = true
        let slow: TypedAnswer.Convert = { [convert] value, metric, from, to in
            try? await Task.sleep(for: .milliseconds(200))
            return await convert(value, metric, from, to)
        }
        let lbStart = box.tapped()
        let kgStart = box.tapped()
        var lb = lbStart, kg = kgStart
        await kg.switchUnits(toUS: false, recorded: nil, recordUnits: "si", convert: slow)
        box.land(kg, from: kgStart)
        await lb.switchUnits(toUS: true, recorded: nil, recordUnits: "si", convert: slow)
        XCTAssertTrue(lb.us, "the lb conversion ran")
        box.land(lb, from: lbStart)
        XCTAssertFalse(box.us, "kg, the last tap")
        XCTAssertEqual(box.text, "80")
    }

    /// US-25 AC39: feet and inches typed on an Arabic or Persian keypad read as their ASCII
    /// twins, as the boxes take them; an empty box still means 0 (US-54 AC10).
    func testFeetAndInchesReadArabicIndicDigits_US25_AC39() {
        func height(_ feet: String, _ inches: String) -> MyData.FeetInches? {
            var box = TypedAnswer(metric: "height", us: true)
            (box.feet, box.inches) = (feet, inches)
            return box.feetInches
        }
        XCTAssertEqual(height("5", "11"), MyData.FeetInches(feet: 5, inches: 11))
        XCTAssertEqual(height("\u{0665}", "\u{0661}\u{0661}"), height("5", "11"))
        XCTAssertEqual(height("\u{06F5}", "\u{06F1}\u{06F1}"), height("5", "11"))
        XCTAssertEqual(height("\u{0665}", ""), MyData.FeetInches(feet: 5, inches: 0))
        XCTAssertEqual(height("", "11"), MyData.FeetInches(feet: 0, inches: 11), "an empty feet box is 0 feet (US-54 AC10)")
        XCTAssertNil(height("", ""))
    }

    /// A weight typed in lb is saved as the right number in the units the edit reads.
    func testATypedWeightIsSavedInTheEditsUnits_AC6() async {
        var weight = TypedAnswer(metric: "weight", us: true)
        weight.text = "220"
        weight.edited = true
        let answer3 = await weight.saved(recordUnits: "si", convert: convert)
        XCTAssertEqual(answer3 ?? 0, 99.79, accuracy: 0.01, "220 lb on a metric record")
        let answer4 = await weight.saved(recordUnits: "conventional", convert: convert)
        XCTAssertEqual(answer4, 220, "as typed on a US one")
        await weight.switchUnits(toUS: false, recorded: nil, recordUnits: "si", convert: convert)
        XCTAssertEqual(weight.text, "99.8", "a typed weight is converted once and stays the person's")
        XCTAssertTrue(weight.edited)
    }

    /// US-54 AC6b (break-test 2026-11-06): 80 kg typed, then lb, then kg shows 80, never 79.8,
    /// and saves 80 in either unit; a keystroke after a switch makes the shown text the answer.
    func testATypedWeightSwitchedToLbAndBackIsWhatWasTyped_AC6b() async {
        var weight = TypedAnswer(metric: "weight")
        weight.text = "80"
        weight.edited = true
        await weight.switchUnits(toUS: true, recorded: nil, recordUnits: "si", convert: convert)
        XCTAssertEqual(weight.text, "176")
        let inLb = await weight.saved(recordUnits: "si", convert: convert)
        XCTAssertEqual(inLb, 80, "shown in lb, saved as typed")
        await weight.switchUnits(toUS: false, recorded: nil, recordUnits: "si", convert: convert)
        XCTAssertEqual(weight.text, "80", "back in kg, as typed")
        XCTAssertFalse(weight.us)
        let inKg = await weight.saved(recordUnits: "si", convert: convert)
        XCTAssertEqual(inKg, 80)
        let onAUSRecord = await weight.saved(recordUnits: "conventional", convert: convert)
        XCTAssertEqual(onAUSRecord ?? 0, 176.37, accuracy: 0.01, "80 kg in lb, not 176 lb")
        // Retyped in lb: that is the answer now, and kg shows its conversion.
        await weight.switchUnits(toUS: true, recorded: nil, recordUnits: "si", convert: convert)
        weight.text = "180"
        await weight.switchUnits(toUS: false, recorded: nil, recordUnits: "si", convert: convert)
        XCTAssertEqual(weight.text, "81.6", "180 lb in kg")
        let retyped = await weight.saved(recordUnits: "si", convert: convert)
        XCTAssertEqual(retyped ?? 0, 81.65, accuracy: 0.01, "180 lb, whatever kg shows")
    }

    /// US-54 AC6b (adversary on ffb0586b): a height saves what was typed, in either unit. 183 cm
    /// shown as 6 ft 0 in saves 183 cm, never 182.88; 6 ft 0 in shown as cm saves 6 ft 0 in.
    func testATypedHeightSwitchedToFeetSavesWhatWasTyped_AC6b() async {
        var cm = TypedAnswer(metric: "height")
        cm.text = "183"
        cm.edited = true
        await cm.switchUnits(toUS: true, recorded: nil, recordUnits: "si", convert: convert)
        XCTAssertEqual(cm.feetInches, MyData.FeetInches(feet: 6, inches: 0))
        let fromCm = await cm.edit(recordUnits: "si", convert: convert)
        XCTAssertEqual(fromCm, .profile(height: 183), "183 cm as typed")
        var feet = TypedAnswer(metric: "height", us: true)
        (feet.feet, feet.inches) = ("6", "0")
        feet.edited = true
        await feet.switchUnits(toUS: false, recorded: nil, recordUnits: "si", convert: convert)
        let fromFeet = await feet.edit(recordUnits: "si", convert: convert)
        XCTAssertEqual(fromFeet, .feetInches(feet: 6, inches: 0), "6 ft 0 in as typed")
    }

    /// US-54 AC6b (adversary on ffb0586b): 80 kg typed, shown in lb, is not 80.2 kg's repeat:
    /// the tolerance is the typed unit's half step, 0.05 kg, not half a pound.
    func testAWeightTypedInKgShownInLbKeepsTheKgTolerance_AC6b() async {
        var weight = TypedAnswer(metric: "weight")
        weight.text = "80"
        weight.edited = true
        await weight.switchUnits(toUS: true, recorded: 80.2, recordUnits: "si", convert: convert)
        let repeated = await weight.repeats(80.2, recordUnits: "si", convert: convert)
        XCTAssertFalse(repeated, "80 kg on 80.2 kg is written")
    }

    /// A height typed in feet and inches or centimetres is the right height, in either record's units.
    func testATypedHeightIsSavedInTheEditsUnits_AC6() async {
        var height = TypedAnswer(metric: "height")
        height.text = "170"
        height.edited = true
        let answer5 = await height.saved(recordUnits: "si", convert: convert)
        XCTAssertEqual(answer5, 170)
        let answer6 = await height.saved(recordUnits: "conventional", convert: convert)
        XCTAssertEqual(answer6 ?? 0, 66.93, accuracy: 0.01, "170 cm in inches on a US record")
        await height.switchUnits(toUS: true, recorded: nil, recordUnits: "si", convert: convert)
        XCTAssertEqual(height.feetInches, MyData.FeetInches(feet: 5, inches: 7), "170 cm is 5 ft 7 in")
        await height.switchUnits(toUS: false, recorded: nil, recordUnits: "si", convert: convert)
        XCTAssertEqual(height.text, "170")
    }

    /// A prefilled height switched to feet and inches shows the record's height there and saves nothing;
    /// the weight's box and meaning are its own.
    func testAHeightSwitchLeavesTheWeightAlone_AC6() async {
        var height = TypedAnswer(metric: "height")
        var weight = TypedAnswer(metric: "weight")
        await height.show(178, recordUnits: "si", convert: convert)
        await weight.show(70, recordUnits: "si", convert: convert)
        await height.switchUnits(toUS: true, recorded: 178, recordUnits: "si", convert: convert)
        XCTAssertEqual(height.feetInches, MyData.FeetInches(feet: 5, inches: 10))
        let answer7 = await height.saved(recordUnits: "si", convert: convert)
        XCTAssertNil(answer7)
        XCTAssertFalse(weight.us, "weight stays in kg")
        weight.text = "72"
        weight.edited = true
        let answer8 = await weight.saved(recordUnits: "si", convert: convert)
        XCTAssertEqual(answer8, 72, "72 kg is saved as 72 kg")
    }
    /// US-54 AC5: a weight equal to the record's latest writes nothing, even typed again, on
    /// today's row or an earlier day's; a different one is written. The latest comes from the
    /// real engine's My data, as the screen reads it.
    func testRetypingTheRecordsWeightWritesNothing_AC5() async throws {
        let now = try Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        let empty = try engine.blocking { try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        for day in ["2026-10-21", "2026-09-02"] {
            let saved = try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 70, day: day), to: empty, now: now, deviceId: "test") }.record, day)
            let latest = try engine.blocking { try $0.myData(recordJSON: saved, now: now, deviceId: "test") }.vitals.first { $0.metric == "weight" }?.latest
            let recorded = try XCTUnwrap(latest.flatMap { Double($0.value) }, day)
            func typed(_ text: String, us: Bool = false) -> TypedAnswer {
                var weight = TypedAnswer(metric: "weight", us: us)
                weight.text = text
                weight.edited = true
                return weight
            }
            let answer9 = await typed("70").repeats(recorded, recordUnits: "si", convert: convert)
            XCTAssertTrue(answer9, "\(day): 70 on 70.0 kg writes nothing")
            let answer10 = await typed("154", us: true).repeats(recorded, recordUnits: "si", convert: convert)
            XCTAssertTrue(answer10, "\(day): 154 lb is 70 kg to the pound")
            let answer11 = await typed("70.2").repeats(recorded, recordUnits: "si", convert: convert)
            XCTAssertFalse(answer11, "\(day): 70.2 is written")
            let answer12 = await typed("156", us: true).repeats(recorded, recordUnits: "si", convert: convert)
            XCTAssertFalse(answer12, "\(day): 156 lb is written")
            let answer13 = await typed("70").repeats(nil, recordUnits: "si", convert: convert)
            XCTAssertFalse(answer13, "no weight yet: written")
        }
    }

    /// AC3b (Brad 2026-10-26): what Apple Health supplied is not asked again; the summary
    /// comes last, and only when something was supplied.
    func testHealthsAnswersAreNotAskedAgain_AC3b() {
        let all: Set<OnboardingStep> = [.sex, .birth, .height, .weight]
        XCTAssertEqual(OnboardingSteps.next(after: .health, profile: profile(), onlyMissing: false, skip: all), .review, "the sheet, then the summary")
        XCTAssertNil(OnboardingSteps.next(after: .review, profile: profile(), onlyMissing: false, skip: all), "Continue opens My plan")
        var step = OnboardingStep.health
        var seen = [step]
        while let next = OnboardingSteps.next(after: step, profile: profile(), onlyMissing: false, skip: [.sex, .height]) {
            seen.append(next)
            step = next
        }
        XCTAssertEqual(seen, [.health, .birth, .weight, .review], "only what Health did not give")
    }

    /// AC3b (a): a weight more than a year old is asked again; a newer one is supplied.
    func testAWeightOlderThanAYearIsAskedAgain_AC3b() {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let now = Date(timeIntervalSince1970: 1_792_972_800) // 2026-10-26
        let health: Set<OnboardingStep> = [.sex, .weight]
        let held = profile(sex: "female", height: "170")
        XCTAssertEqual(OnboardingSteps.supplied(fromHealth: health, profile: held, weightDay: "2025-10-26", now: now, calendar: utc), health, "a year to the day is fresh")
        XCTAssertEqual(OnboardingSteps.supplied(fromHealth: health, profile: held, weightDay: "2025-10-25", now: now, calendar: utc), [.sex], "older: asked again")
        XCTAssertEqual(OnboardingSteps.supplied(fromHealth: health, profile: held, weightDay: nil, now: now, calendar: utc), [.sex])
        XCTAssertEqual(OnboardingSteps.supplied(fromHealth: [.height], profile: held, weightDay: "2026-10-01", now: now, calendar: utc), [.height], "a weight Health did not give stays out")
        XCTAssertEqual(OnboardingSteps.supplied(fromHealth: [.sex, .birth, .height], profile: profile(), weightDay: nil, now: now, calendar: utc), [],
                       "only what the record holds: an erase since leaves nothing skipped")
    }

    /// US-54 AC9: the year a weight stays fresh is a Gregorian year whatever calendar the phone is set to, so every
    /// client uses one cutoff. An Islamic year is about eleven days shorter, so a weight a Gregorian year old would
    /// read as stale under it. The phone's calendar still gives the time zone the day is read in.
    func testTheWeightYearIsGregorianInAnyCalendar_US54_AC9() {
        let now = Date(timeIntervalSince1970: 1_792_972_800) // 2026-10-26, midnight UTC
        for identifier: Calendar.Identifier in [.islamicUmmAlQura, .hebrew, .persian, .buddhist, .japanese] {
            var phone = Calendar(identifier: identifier)
            phone.timeZone = .gmt
            XCTAssertTrue(OnboardingSteps.fresh("2025-10-26", now: now, calendar: phone), "\(identifier): a Gregorian year to the day is fresh")
            XCTAssertFalse(OnboardingSteps.fresh("2025-10-25", now: now, calendar: phone), "\(identifier): a day more is stale")
            let held = profile(sex: "female", year: 1985, month: 3, height: "170")
            XCTAssertEqual(OnboardingSteps.start(held, healthAsked: true, skip: [.sex], weightDay: "2025-10-26", now: now, calendar: phone), .review, "\(identifier)")
        }
        // The calendar's zone still picks the day: at 1 pm UTC on 25 October 2026 it is already the 26th in Auckland.
        var auckland = Calendar(identifier: .islamicUmmAlQura)
        auckland.timeZone = TimeZone(identifier: "Pacific/Auckland")!
        let lateOn25th = Date(timeIntervalSince1970: 1_792_972_800 - 11 * 3600) // 2026-10-25 13:00 UTC, 02:00 on the 26th in Auckland
        XCTAssertFalse(OnboardingSteps.fresh("2025-10-25", now: lateOn25th, calendar: auckland), "the year counts from the local day")
        XCTAssertTrue(OnboardingSteps.fresh("2025-10-26", now: lateOn25th, calendar: auckland))
    }

    /// AC3b, adversary R1 and Codex R2: once the stale weight is confirmed (today's row), it is
    /// supplied, so Back from the summary skips it and an untouched Continue writes nothing.
    func testBackToAConfirmedStaleWeightDoesNotLoop_AC3b() {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let now = Date(timeIntervalSince1970: 1_792_972_800) // 2026-10-26
        let held = profile(sex: "female", year: 1985, month: 3, height: "170")
        let fromHealth: Set<OnboardingStep> = [.sex, .birth, .height, .weight]
        let before = OnboardingSteps.supplied(fromHealth: fromHealth, profile: held, weightDay: "2024-01-01", now: now, calendar: utc)
        XCTAssertFalse(before.contains(.weight), "stale: asked")
        let after = OnboardingSteps.supplied(fromHealth: fromHealth, profile: held, weightDay: "2026-10-26", now: now, calendar: utc)
        XCTAssertTrue(after.contains(.weight), "confirmed today: no longer stale")
        XCTAssertEqual(OnboardingSteps.next(after: .weight, profile: held, hasWeight: true, onlyMissing: false, skip: after), .review)
        XCTAssertEqual(OnboardingSteps.previous(before: .review, onlyMissing: false, skip: after), .health, "Back skips the confirmed weight")
    }

    /// AC3b, adversary R2: a relaunch keeps both guards. Which steps came from Health is kept
    /// (step names only, no values); what is supplied is worked out again from the record.
    func testARelaunchKeepsBothGuards_AC3b() {
        let fromHealth: Set<OnboardingStep> = [.sex, .birth, .height, .weight]
        XCTAssertEqual(OnboardingSteps.decode(OnboardingSteps.encode(fromHealth)), fromHealth)
        XCTAssertEqual(OnboardingSteps.decode(""), [])
        XCTAssertEqual(OnboardingSteps.decode("9,x,1"), [.sex], "unknown entries are dropped")
        let held = profile(sex: "female", year: 1985, month: 3, height: "170")
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let now = Date(timeIntervalSince1970: 1_792_972_800) // 2026-10-26
        XCTAssertEqual(OnboardingSteps.start(held, healthAsked: true, skip: fromHealth, weightDay: "2026-09-01", now: now, calendar: utc), .review,
                       "everything from Health: the summary again")
        XCTAssertEqual(OnboardingSteps.start(held, healthAsked: true, skip: [.sex, .birth, .height], weightDay: "2024-01-01", now: now, calendar: utc), .weight,
                       "a stale weight: asked again")
        XCTAssertEqual(OnboardingSteps.start(profile(sex: "female"), healthAsked: true, skip: [.sex]), .birth)
    }

    /// AC3b, Codex R1 (2026-10-26): sex, birth and height came from Health and the weight was
    /// typed by hand; a relaunch then resumes at the summary, not the weight question again.
    /// A weight more than a year old is still asked.
    func testARelaunchAfterATypedWeightResumesAtTheSummary_AC3b() {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let now = Date(timeIntervalSince1970: 1_792_972_800) // 2026-10-26
        let held = profile(sex: "female", year: 1985, month: 3, height: "170")
        let fromHealth: Set<OnboardingStep> = [.sex, .birth, .height]
        let skip = OnboardingSteps.supplied(fromHealth: fromHealth, profile: held, weightDay: "2026-10-26", now: now, calendar: utc)
        XCTAssertFalse(skip.contains(.weight), "typed, not from Health")
        XCTAssertEqual(OnboardingSteps.start(held, healthAsked: true, skip: skip, weightDay: "2026-10-26", now: now, calendar: utc), .review)
        XCTAssertEqual(OnboardingSteps.start(held, healthAsked: true, skip: skip, weightDay: "2025-01-01", now: now, calendar: utc), .weight, "stale: asked")
        XCTAssertEqual(OnboardingSteps.start(held, healthAsked: true, skip: skip, weightDay: nil, now: now, calendar: utc), .weight)
        XCTAssertEqual(OnboardingSteps.start(held, healthAsked: true, skip: [], weightDay: "2026-10-26", now: now, calendar: utc), .weight, "no Health: no summary")
    }

    /// AC3b, review E3/A4: Health's sex and birth go in one profile edit, only what the record lacks.
    func testHealthsSexAndBirthAreOneEdit_AC3b() {
        let given = HealthCharacteristics(sex: "female", birth: DateComponents(year: 1985, month: 3, day: 9))
        XCTAssertEqual(OnboardingSteps.healthEdit(given, profile: profile()), .profile(sex: "female", birthYear: 1985, birthMonth: 3))
        XCTAssertEqual(OnboardingSteps.healthEdit(given, profile: profile(sex: "male")), .profile(birthYear: 1985, birthMonth: 3), "the record's sex stays")
        XCTAssertEqual(OnboardingSteps.healthEdit(HealthCharacteristics(sex: "other"), profile: profile()), nil, "nothing to save")
        XCTAssertEqual(OnboardingSteps.healthEdit(given, profile: profile(sex: "male", year: 1970, month: 1)), nil)
    }

    /// AC3b, review: the summary's height reads as words to VoiceOver.
    func testTheSummaryHeightIsSpokenInWords_AC3b() {
        let us = MyData.Profile(sex: "male", birthYear: 1970, birthMonth: 12, height: "70", heightUnit: "in", feetInches: MyData.FeetInches(feet: 5, inches: 10))
        XCTAssertEqual(OnboardingSteps.spoken(.height, text: "5 ft 10 in", profile: us), "Height, 5 feet 10 inches")
        XCTAssertEqual(OnboardingSteps.spoken(.height, text: "170 cm", profile: profile(height: "170")), "Height, 170 cm")
        XCTAssertEqual(OnboardingSteps.spoken(.sex, text: "Male", profile: us), "Sex, Male")
        XCTAssertEqual(OnboardingSteps.spoken(.weight, text: "150 lb", profile: us), "Weight, 150 lb")
        XCTAssertEqual(OnboardingStep.birth.name, "Birth month and year", "the Edit button's name too")
        XCTAssertEqual(MyData.sexLabel("female"), "Female")
    }

    /// AC3b (b): each summary line in the record's own words and units.
    func testTheSummaryLinesSayWhatHealthGave_AC3b() {
        let metric = profile(sex: "female", year: 1985, month: 3, height: "170")
        XCTAssertEqual(OnboardingSteps.summary(.sex, profile: metric, weight: nil), "Female")
        XCTAssertEqual(OnboardingSteps.summary(.birth, profile: metric, weight: nil), "Born March 1985")
        XCTAssertEqual(OnboardingSteps.summary(.height, profile: metric, weight: nil), "170 cm")
        XCTAssertEqual(OnboardingSteps.summary(.weight, profile: metric, weight: (value: "68", unit: "kg")), "68 kg")
        let us = MyData.Profile(sex: "male", birthYear: 1970, birthMonth: 12, height: "70", heightUnit: "in", feetInches: MyData.FeetInches(feet: 5, inches: 10))
        XCTAssertEqual(OnboardingSteps.summary(.sex, profile: us, weight: nil), "Male")
        XCTAssertEqual(OnboardingSteps.summary(.height, profile: us, weight: nil), "5 ft 10 in", "an engine with no heightText: as before")
        var withText = us
        withText.heightText = "5'10\""
        XCTAssertEqual(OnboardingSteps.summary(.height, profile: withText, weight: nil), "5'10\"", "the web's form (US-25 AC45)")
        XCTAssertEqual(OnboardingSteps.summary(.weight, profile: us, weight: (value: "150", unit: "lb")), "150 lb")
        XCTAssertNil(OnboardingSteps.summary(.weight, profile: us, weight: nil))
    }

    /// AC3b: Back skips the supplied steps; from the summary it reaches the last question asked.
    func testBackSkipsWhatHealthSupplied_AC3b() {
        XCTAssertEqual(OnboardingSteps.previous(before: .review, onlyMissing: false, skip: [.sex, .birth, .height, .weight]), .health)
        XCTAssertEqual(OnboardingSteps.previous(before: .review, onlyMissing: false, skip: [.sex, .weight]), .height)
        XCTAssertEqual(OnboardingSteps.previous(before: .height, onlyMissing: false, skip: [.birth]), .sex)
        XCTAssertEqual(OnboardingSteps.previous(before: .sex, onlyMissing: false, skip: []), .health)
        XCTAssertNil(OnboardingSteps.previous(before: .sex, onlyMissing: true, skip: []), "no Apple Health page after a cloud connect")
    }

    /// US-02 AC7: a weight's thousands reading is never in range and the decimal one is never
    /// chosen, so "100,500" and "1,234" kg both wait, and the page asks: never silently disabled.
    func testACommaWeightIsAskedAbout_US02AC7() {
        var weight = TypedAnswer(metric: "weight")
        weight.text = "100,500"
        XCTAssertNil(weight.value)
        XCTAssertEqual(weight.question, "Did you mean 100500 or 100.5?")
        weight.text = "1,234"
        XCTAssertNil(weight.value)
        XCTAssertEqual(weight.question, "Did you mean 1234 or 1.234?")
        weight.text = "82"
        XCTAssertNil(weight.question)
    }

    /// The hint above "Continue", short and in plain words (Brad 2026-10-25; words Brad 2026-11-09,
    /// after App Review 5.1.1(iv): it says what Apple asks, never which switches to turn on).
    func testTheAppleHealthHintSaysWhatApplesSheetAsks_AC3() {
        XCTAssertEqual(OnboardingView.appleAsksNextWords, "Next, Apple asks which data to share.")
    }
}
