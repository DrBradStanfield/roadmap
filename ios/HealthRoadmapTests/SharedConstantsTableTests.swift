import CryptoKit
import SwiftUI
import XCTest
@testable import HealthRoadmap

final class SharedConstantsTableTests: XCTestCase {
    private typealias Row = [String: Any]
    // Must match shared-constants.test.ts in CI.
    // Check each changed value against the native copies before updating.
    static let tableSHA256 = "065a5b7b85c24db636d8684b2770f10bc384918bc452de18a49dfb53f0a1d5d6"

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "shared-constants", withExtension: "json"),
                                "the table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the copies, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func range(_ row: Any?) throws -> ClosedRange<Int> {
        let row = try XCTUnwrap(row as? Row)
        return try XCTUnwrap(row["min"] as? Int)...XCTUnwrap(row["max"] as? Int)
    }

    func testTheBirthPickerBoundsAreHealthCores_US25_AC42() throws {
        let table = try table()
        XCTAssertEqual(DayText.earliestBirthYear, table["birthYearMin"] as? Int, "BIRTH_YEAR_MIN")
        XCTAssertEqual(DayText.birthYears(now: Date()).last, DayText.earliestBirthYear)
        let cases = try XCTUnwrap(table["latestBirthMonth"] as? [Row])
        XCTAssertFalse(cases.isEmpty)
        for row in cases {
            let now = try XCTUnwrap(ISO8601DateFormatter().date(from: try XCTUnwrap(row["now"] as? String)))
            let year = try XCTUnwrap(row["year"] as? Int)
            XCTAssertEqual(DayText.latestBirthMonth(year: year, now: now), row["month"] as? Int, "\(year) at \(row["now"] ?? "")")
        }
    }

    func testTheHeightWheelsAreHealthCores_US25_AC42() throws {
        let table = try table()
        XCTAssertEqual(FeetInchesSheet.feetRange, try range(table["heightFeet"]), "feet across UNIT_DEFS' height range")
        XCTAssertEqual(FeetInchesSheet.inchesRange, try range(table["heightInches"]), "inches")
    }

    func testTheBloodPressurePauseIsHealthCores_US25_AC42() throws {
        let ms = try XCTUnwrap(try table()["advancePauseMs"] as? Int)
        XCTAssertEqual(SystolicAdvance.pause, .milliseconds(ms), "ADVANCE_PAUSE_MS")
    }

    /// An older engine can omit reader limits, so the defaults must match today's engine.
    func testTheLabReaderFallbacksAreHealthCores_US25_AC42() throws {
        let limits = try XCTUnwrap(try table()["phoneUploadLimits"] as? Row)
        let today = LabFileReader.Limits.today
        XCTAssertEqual(today.pdfPages, limits["pdfPages"] as? Int)
        XCTAssertEqual(today.textPageChars, limits["textPageChars"] as? Int)
        XCTAssertEqual(today.textPageThreshold, limits["textPageThreshold"] as? Int)
        XCTAssertEqual(today.pdfRenderScale, limits["pdfRenderScale"] as? Double)
        XCTAssertEqual(today.pdfMaxRenderSide, limits["pdfMaxRenderSide"] as? Int)
        XCTAssertEqual(today.pdfJpegQuality, limits["pdfJpegQuality"] as? Double)
        XCTAssertEqual(today.photoPx, limits["photoPx"] as? Int)
        XCTAssertEqual(today.filesPerPick, limits["filesPerPick"] as? Int)
        XCTAssertEqual(LabFileReader.maxFolderFiles, limits["zipMembers"] as? Int)
        XCTAssertEqual(LabFileReader.maxFileBytes, limits["fileBytes"] as? Int)
        XCTAssertEqual(LabFileReader.maxFolderBytes, limits["folderBytes"] as? Int)
    }

    @MainActor func testTheLpaUnitsAreHealthCores_US25_AC43() throws {
        let units = RecordStore.lpaUnits
        XCTAssertEqual(units, try XCTUnwrap(try table()["lpaUnits"] as? [String]), "LPA_UNITS")
    }

    func testTheTopicsAndUploadPlacementsAreHealthCores_US25_AC55() throws {
        let table = try table()
        XCTAssertEqual(HealthTopic.allCases.map(\.rawValue), try XCTUnwrap(table["topicIds"] as? [String]), "TOPICS")
        XCTAssertEqual(HealthTopic.allCases.filter { $0.uploadLabsEvent != nil }.map(\.rawValue),
                       try XCTUnwrap(table["uploadLabsPlacements"] as? [String]), "UPLOAD_LABS_PLACEMENTS")
    }

    func testTheSaveWordsAreTheWebs_US25_AC55() throws {
        let words = try XCTUnwrap(try table()["syncWords"] as? [String: String])
        for provider in CloudProvider.allCases {
            let named = { (key: String) in try XCTUnwrap(words[key]).replacingOccurrences(of: "{provider}", with: provider.label) }
            XCTAssertEqual(SyncStatusText.headline(.saving, provider: provider), try named("saving"), provider.label)
            XCTAssertEqual(SyncStatusText.headline(.synced(.now), provider: provider), try named("synced"), provider.label)
            XCTAssertEqual(SyncStatusText.headline(.problem(SyncProblem(kind: .unreachable)), provider: provider), try named("notSynced"), provider.label)
        }
    }

    @MainActor func testTheSignInAndNotReachedWordsAreTheWebs_US09_AC76() throws {
        let words = try XCTUnwrap(try table()["syncProblemWords"] as? [String: String])
        XCTAssertEqual(OAuthClient.Failure.signInAgain.errorDescription, try XCTUnwrap(words["signInDetail"]))
        for provider in CloudProvider.allCases {
            let named = try XCTUnwrap(words["notReached"]).replacingOccurrences(of: "{provider}", with: provider.label)
            XCTAssertEqual(SyncProblem(kind: .unreachable).words(provider), named, provider.label)
        }
    }

    @MainActor func testTheChatAndEraseLinesAreHealthCores_US25_AC55() throws {
        let table = try table()
        XCTAssertEqual(ChatEdits.moved, try XCTUnwrap(table["recordChangedSinceAsked"] as? String), "RECORD_CHANGED_SINCE_ASKED")
        let line = " " + (try XCTUnwrap(table["chatDeleted"] as? String))
        XCTAssertTrue(EraseText.failed("Reason.", chatErased: true, cloudChatErased: false, provider: .dropbox).hasSuffix(line))
        XCTAssertTrue(EraseText.notWritten("Reason.", chatErased: true).hasSuffix(line))
    }

    func testEntryQuestions_US83_AC5() throws {
        let words = try XCTUnwrap(try table()["questionWords"] as? [String: String])
        for step in OnboardingStep.questions {
            XCTAssertEqual(step.name, words[String(describing: step)])
        }
        for sex in ["female", "male"] { XCTAssertEqual(MyData.sexLabel(sex), words[sex]) }
    }

    /// Android's words, with "iPhone" for "phone". Its others name fewer copies, or are its own.
    func testAndroidErasesInTheseWords_US83_AC8() throws {
        let words = try XCTUnwrap(try table()["eraseWords"] as? [String: String]).mapValues { $0.replacingOccurrences(of: "this phone", with: "this iPhone") }
        XCTAssertEqual(EraseText.title, words["title"])
        XCTAssertEqual(EraseText.finalTitle, words["confirmTitle"])
        XCTAssertEqual(EraseText.finalMessage, words["confirmDetail"])
        XCTAssertEqual(EraseText.deleteButton, words["confirm"])
        XCTAssertEqual(EraseText.unreadable, words["notRead"])
        XCTAssertEqual(EraseText.confirmLocal, try XCTUnwrap(words["damaged"]) + " Copies in a cloud account may return if you reconnect.")
    }

    func testThePressureOrderWordsAreHealthCores_US03_AC14() throws {
        XCTAssertEqual(BloodPressureSheet.pressureOrder, try XCTUnwrap(try table()["pressureOrder"] as? String), "PRESSURE_ORDER")
    }

    func testTheTypedValueLineIsHealthCores_US25_AC13j() throws {
        XCTAssertEqual(AppleHealthSection.typedKept, try XCTUnwrap(try table()["typedValueKept"] as? String), "TYPED_VALUE_KEPT")
    }

    func testTheChatLimitsAreHealthCores_US52_AC28() throws {
        let chat = try XCTUnwrap(try table()["chat"] as? Row)
        XCTAssertEqual(ChatLimits.maxChars, chat["questionChars"] as? Int, "MAX_CHARS")
        XCTAssertEqual(ChatLimits.maxHistoryMessages, chat["historyMessages"] as? Int, "MAX_HISTORY_MESSAGES")
        XCTAssertEqual(ChatLimits.cutNotice, chat["cutNotice"] as? String, "CUT_NOTICE")
        let cuts = try XCTUnwrap(chat["cuts"] as? [Row])
        XCTAssertFalse(cuts.isEmpty)
        for row in cuts {
            let text = try XCTUnwrap(row["text"] as? String), max = try XCTUnwrap(row["max"] as? Int)
            XCTAssertEqual(ChatLimits.cut(text, to: max), row["kept"] as? String, "\(text.unicodeScalars.map { $0.value }) at \(max)")
        }
        let long = String(repeating: "a", count: ChatLimits.maxChars + 1)
        XCTAssertEqual(ChatLimits.edit(long).text.utf16.count, ChatLimits.maxChars)
        XCTAssertTrue(ChatLimits.edit(long).cut)
        XCTAssertEqual(ChatLimits.edit(String(long.dropLast())).cut, false, "a question at the cap is whole")
    }

    func testThePaletteIsHealthCores_US25_AC42() throws {
        try assertPalette("metricTint", "labTint", .light)
        try assertPalette("metricTintDark", "labTintDark", .dark)
        let marker = try XCTUnwrap(try table()["markerTint"] as? [String: String])
        XCTAssertEqual([Self.hex(MetricChart.markerColor, .light), Self.hex(MetricChart.markerColor, .dark)], [marker["light"], marker["dark"]])
    }

    private func assertPalette(_ metrics: String, _ lab: String, _ style: UIUserInterfaceStyle) throws {
        let table = try table()
        let tints = try XCTUnwrap(table[metrics] as? [String: String])
        XCTAssertFalse(tints.isEmpty)
        var expected = tints.filter { $0.key != MyData.bloodPressure && $0.key != "diastolic_bp" }.mapValues { [$0] }
        expected[MyData.bloodPressure] = [try XCTUnwrap(tints[MyData.bloodPressure]), try XCTUnwrap(tints["diastolic_bp"])]
        expected["psa"] = [try XCTUnwrap(table[lab] as? String)]
        for (metric, hexes) in expected {
            let colors = try XCTUnwrap(MetricChart.palette[metric], "\(metric) has no colour on the phone")
            XCTAssertEqual(colors.map { Self.hex($0, style) }, hexes, "\(metric) in \(metrics)")
        }
        XCTAssertEqual(Self.hex(MetricChart.labTint, style), table[lab] as? String, "the lab slate")
    }

    private static func hex(_ color: Color, _ style: UIUserInterfaceStyle) -> String {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).getRed(&r, green: &g, blue: &b, alpha: &a)
        return String(format: "#%02X%02X%02X", Int((r * 255).rounded()), Int((g * 255).rounded()), Int((b * 255).rounded()))
    }

    func testLiveMaths_US83_AC22() throws {
        let shared = try table()
        let cases = try XCTUnwrap(shared["liveCases"] as? Row)
        let display = try XCTUnwrap(shared["liveDisplay"] as? Row)
        let words = try XCTUnwrap(display["words"] as? [String: String])
        var calendar = Calendar(identifier: .gregorian)
        for row in try XCTUnwrap(cases["nights"] as? [Row]) {
            calendar.timeZone = try XCTUnwrap(TimeZone(identifier: try XCTUnwrap(row["zone"] as? String)))
            let start = try XCTUnwrap(ISO8601DateFormatter().date(from: try XCTUnwrap(row["instant"] as? String)))
            let segment = SleepSegment(stage: .asleep, start: start, end: start.addingTimeInterval(1), source: "")
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = calendar.timeZone
            formatter.dateFormat = "yyyy-MM-dd"
            XCTAssertEqual(formatter.string(from: LiveMaths.nightDay(of: segment, calendar: calendar)), row["result"] as? String)
        }
        let today = Date(timeIntervalSinceReferenceDate: 0)
        for row in try XCTUnwrap(cases["overlaps"] as? [Row]) {
            let spans = try XCTUnwrap(row["intervals"] as? [[Double]])
            let dates = spans.map { (today.addingTimeInterval($0[0]), today.addingTimeInterval($0[1])) }
            XCTAssertEqual(LiveMaths.covered(dates), row["seconds"] as? Double)
        }
        for row in try XCTUnwrap(cases["summaries"] as? [Row]) {
            let values = try XCTUnwrap(row["values"] as? [Any]).map { $0 as? Double }
            let points = values.map { LivePoint(start: today, value: $0) }
            for range in [LiveRange.day, .week, .month] {
                let key = range == .day ? "total" : "average"
                let headline = LiveMaths.headline(.steps, range: range, points: points)
                XCTAssertEqual(headline.title, words[key])
                XCTAssertEqual(headline.parts.first?.number, (row[key] as? Double).map { LiveMetric.steps.text($0) })
            }
            let nights = values.compactMap { $0 }.map {
                SleepNight(day: today, segments: [], asleep: $0, inBed: 0, stages: [:])
            }
            XCTAssertEqual(LiveMaths.average(nights, \.asleep), row["asleep"] as? Double)
        }
        for row in try XCTUnwrap(cases["trends"] as? [Row]) {
            let ages = try XCTUnwrap(row["days"] as? [Int])
            let held = try ages.map { age in
                (day: try XCTUnwrap(calendar.date(byAdding: .day, value: -age, to: today)), value: Double(age))
            }
            XCTAssertEqual(LiveMaths.trend(held, today: today, calendar: calendar), row["selected"] as? [Double])
        }
    }
}
