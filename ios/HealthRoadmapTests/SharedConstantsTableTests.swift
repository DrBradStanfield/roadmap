import CryptoKit
import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-25 AC42: the phone's hand-held copies of health-core values equal the table generated
/// from health-core (packages/health-core/src/__fixtures__/shared-constants.json, made by
/// shared-constants.test.ts and copied here by ios/scripts/build-engine.mjs). The phone keeps
/// them as native constants; this test is the pin. A table hash other than this one fails, so
/// a changed table never passes unread; shared-constants.test.ts checks the same hash in CI.
final class SharedConstantsTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// SHA-256 of the table file's bytes these copies were checked against. After a regenerated
    /// table, check the copies against each changed value, then update this pin.
    static let tableSHA256 = "6c1064134840c86a7777a4bad68d15cdaf22e640f7d0d521257cb7a99d46ad32"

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

    /// US-25 AC43: Lp(a)'s unit menu offers health-core's LPA_UNITS, in the web's order.
    @MainActor func testTheLpaUnitsAreHealthCores_US25_AC43() throws {
        let units = RecordStore.lpaUnits
        XCTAssertEqual(units, try XCTUnwrap(try table()["lpaUnits"] as? [String]), "LPA_UNITS")
    }

    /// US-25 AC55: My health's topics are health-core's TOPICS, in order, and the headings that
    /// carry "Upload labs" are UPLOAD_LABS_PLACEMENTS. (The lipid rows come from the engine's
    /// `myData.planRows`, US-62 AC60.)
    func testTheTopicsAndUploadPlacementsAreHealthCores_US25_AC55() throws {
        let table = try table()
        XCTAssertEqual(HealthTopic.allCases.map(\.rawValue), try XCTUnwrap(table["topicIds"] as? [String]), "TOPICS")
        XCTAssertEqual(HealthTopic.allCases.filter { $0.uploadLabsEvent != nil }.map(\.rawValue),
                       try XCTUnwrap(table["uploadLabsPlacements"] as? [String]), "UPLOAD_LABS_PLACEMENTS")
    }

    /// US-25 AC55: the three save words the web says too, for each provider.
    func testTheSaveWordsAreTheWebs_US25_AC55() throws {
        let words = try XCTUnwrap(try table()["syncWords"] as? [String: String])
        for provider in CloudProvider.allCases {
            let named = { (key: String) in try XCTUnwrap(words[key]).replacingOccurrences(of: "{provider}", with: provider.label) }
            XCTAssertEqual(SyncStatusText.headline(.saving, provider: provider), try named("saving"), provider.label)
            XCTAssertEqual(SyncStatusText.headline(.synced(.now), provider: provider), try named("synced"), provider.label)
            XCTAssertEqual(SyncStatusText.headline(.problem(SyncProblem(kind: .unreachable)), provider: provider), try named("notSynced"), provider.label)
        }
    }

    /// US-09 AC76: the sign-in and not-reached words are the web's, with "this iPhone" for the place.
    /// (The "Sign in again" rows are inline in SyncView and WelcomeView; shared-constants.test.ts
    /// reads that source against the table.)
    @MainActor func testTheSignInAndNotReachedWordsAreTheWebs_US09_AC76() throws {
        let words = try XCTUnwrap(try table()["syncProblemWords"] as? [String: String])
        XCTAssertEqual(OAuthClient.Failure.signInAgain.errorDescription, try XCTUnwrap(words["signInDetail"]))
        for provider in CloudProvider.allCases {
            let named = try XCTUnwrap(words["notReached"]).replacingOccurrences(of: "{provider}", with: provider.label)
            XCTAssertEqual(SyncProblem(kind: .unreachable).words(provider), named, provider.label)
        }
    }

    /// US-25 AC55: the chat's "record changed" line and the erase's chat line are health-core's words.
    @MainActor func testTheChatAndEraseLinesAreHealthCores_US25_AC55() throws {
        let table = try table()
        XCTAssertEqual(ChatEdits.moved, try XCTUnwrap(table["recordChangedSinceAsked"] as? String), "RECORD_CHANGED_SINCE_ASKED")
        let line = " " + (try XCTUnwrap(table["chatDeleted"] as? String))
        XCTAssertTrue(EraseText.failed("Reason.", chatErased: true, cloudChatErased: false, provider: .dropbox).hasSuffix(line))
        XCTAssertTrue(EraseText.notWritten("Reason.", chatErased: true).hasSuffix(line))
    }

    /// US-03 AC14: the blood pressure sheet's line for a pair the wrong way up is PRESSURE_ORDER.
    func testThePressureOrderWordsAreHealthCores_US03_AC14() throws {
        XCTAssertEqual(BloodPressureSheet.pressureOrder, try XCTUnwrap(try table()["pressureOrder"] as? String), "PRESSURE_ORDER")
    }

    /// US-52 AC28: the question cap, the history count and the cut notice are health-core's, and
    /// ChatLimits.cut gives cutText's answer for each case, an emoji astride the cut among them.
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

    /// Only the light values: the web defines no dark ones, and the phone keeps its own.
    func testThePaletteLightValuesAreHealthCores_US25_AC42() throws {
        let table = try table()
        let tints = try XCTUnwrap(table["metricTint"] as? [String: String])
        XCTAssertFalse(tints.isEmpty)
        var expected = tints.filter { $0.key != MyData.bloodPressure && $0.key != "diastolic_bp" }.mapValues { [$0] }
        expected[MyData.bloodPressure] = [try XCTUnwrap(tints[MyData.bloodPressure]), try XCTUnwrap(tints["diastolic_bp"])]
        expected["psa"] = [try XCTUnwrap(table["labTint"] as? String)]
        for (metric, hexes) in expected {
            let colors = try XCTUnwrap(MetricChart.palette[metric], "\(metric) has no colour on the phone")
            XCTAssertEqual(colors.map(Self.lightHex), hexes, metric)
        }
        XCTAssertEqual(Self.lightHex(MetricChart.labTint), table["labTint"] as? String, "the lab slate")
    }

    /// "#RRGGBB" of a colour as light mode draws it.
    private static func lightHex(_ color: Color) -> String {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)).getRed(&r, green: &g, blue: &b, alpha: &a)
        return String(format: "#%02X%02X%02X", Int((r * 255).rounded()), Int((g * 255).rounded()), Int((b * 255).rounded()))
    }
}
