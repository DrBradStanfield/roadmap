import XCTest
@testable import HealthRoadmap

/// US-77 AC23: a screening test's line ("Sep 2025 · FIT test (annual) · Normal" under Past tests, and the My health
/// row's "FIT test (annual) · Sep 2025 · Normal") takes its method and result words from the engine's history entry,
/// for every method and result, whatever the form asks at the person's age; the month stays in the phone's language,
/// as the other dated rows show it. A table over every method x result (and none) x three ages, through a real engine.
@MainActor
final class ScreeningLineTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Screening Line \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    func testEveryMethodAndResultReadsInTheEnginesWordsAtEveryAge_US77_AC23() async throws {
        var checked = 0
        for birthYear in [1951, 1960, 1976] {
            let place = folder.appending(path: "\(birthYear)")
            try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
            let store = try RecordStore(folder: place, engine: try HealthEngine(), deviceId: "test")
            await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: birthYear, birthMonth: 4, height: 165)))
            await XCTAssertSaved(await store.apply(.form(.screening(key: "lung_smoking_history", value: "former_smoker"))))
            await XCTAssertSaved(await store.apply(.form(.screening(key: "lung_pack_years", value: "30"))))
            var months = (store.myData?.months.past ?? []).reversed().makeIterator()
            let shown = ScreeningRecord.sections(store.myData?.screenings ?? []).flatMap(\.records).filter(\.recordsTests)
            XCTAssertFalse(shown.isEmpty, "born \(birthYear): a screening records tests")
            for screening in shown {
                // The engine's own result list for this screening (the add sheet's), a source apart from the history.
                let results = try XCTUnwrap(store.myData?.screeningResults?.value?[screening.id], screening.id)
                for method in screening.methods {
                    for result in results.map(Optional.some) + [nil] {
                        let month = try XCTUnwrap(months.next(), "enough months for every test")
                        await XCTAssertSaved(await store.apply(.screeningTest(screening: screening.id, method: method.value, date: month, result: result?.value)))
                        let current = try XCTUnwrap(ScreeningRecord.find(screening.id, in: store.myData))
                        let entry = try XCTUnwrap(store.myData?.screeningHistory?.value?[screening.id]?.first { $0.date == month })
                        let expected = [ScreeningRecord.shortMonth(month), current.methods.count > 1 ? method.label : "", result?.label ?? ""]
                            .filter { !$0.isEmpty }.joined(separator: " · ")
                        let case_ = "born \(birthYear) \(screening.id) \(method.value) \(result?.value ?? "none")"
                        XCTAssertEqual(current.line(entry, dateFirst: true), expected, case_)
                        if let result { XCTAssertNotEqual(result.label, result.value, "\(case_): words, not a key") }
                        checked += 1
                    }
                }
                // The My health row: the current test in the same words, method first.
                let record = try XCTUnwrap(ScreeningRecord.find(screening.id, in: store.myData))
                let history = store.myData?.screeningHistory?.value?[screening.id] ?? []
                let marked = try XCTUnwrap(history.first { $0.current == true }, "\(screening.id): a current test")
                XCTAssertEqual(record.summary(history), record.line(marked, dateFirst: false))
                XCTAssertTrue(record.summary(history)?.contains(ScreeningRecord.shortMonth(marked.date)) == true)
            }
        }
        XCTAssertGreaterThanOrEqual(checked, 90, "the table ran (99 rows at the time of writing)")
    }

    /// At 66 the form no longer asks cervical's method or result: the result still reads in the engine's words. The
    /// method is left out, as for a one-method screening, since the form offers none (`methods` is empty).
    func testACervicalResultReadsInWordsWhenTheFormNoLongerAsksIt_US77_AC23() async throws {
        let store = try RecordStore(folder: folder, engine: try HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1960, birthMonth: 4, height: 165)))
        let month = try XCTUnwrap(store.myData?.months.past.dropLast(24).last)
        await XCTAssertSaved(await store.apply(.screeningTest(screening: "cervical", method: "hpv_every_5yr", date: month, result: "awaiting")))
        let cervical = try XCTUnwrap(ScreeningRecord.find("cervical", in: store.myData))
        XCTAssertTrue(cervical.methods.isEmpty, "the form asks no cervical method at 66")
        let entry = try XCTUnwrap(store.myData?.screeningHistory?.value?["cervical"]?.first)
        XCTAssertEqual(cervical.line(entry, dateFirst: true), "\(ScreeningRecord.shortMonth(month)) · Awaiting results")
    }

    /// Once the form no longer asks about a screening, its Latest test reads as one line, the current test's: cervical
    /// at 66 and colorectal at 80. While the form asks (at 50) the line is nil and the form's own rows show.
    func testTheLatestTestKeepsALineWhenTheFormNoLongerAsks_US77_AC10() async throws {
        let year = Calendar(identifier: .gregorian).component(.year, from: .now)
        for (id, method, age, asks) in [("cervical", "hpv_every_5yr", 66, false), ("colorectal", "fit_annual", 80, false),
                                        ("cervical", "hpv_every_5yr", 50, true), ("colorectal", "fit_annual", 50, true)] {
            let why = "\(id) at \(age)"
            let place = folder.appending(path: why)
            try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
            let store = try RecordStore(folder: place, engine: try HealthEngine(), deviceId: "test")
            await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: year - age, birthMonth: 1, height: 165)))
            let months = try XCTUnwrap(store.myData?.months.past)
            let (older, newer) = (try XCTUnwrap(months.dropLast(36).last), try XCTUnwrap(months.dropLast(24).last))
            await XCTAssertSaved(await store.apply(.screeningTest(screening: id, method: method, date: older, result: "normal")))
            await XCTAssertSaved(await store.apply(.screeningTest(screening: id, method: method, date: newer, result: "awaiting")))
            let screening = try XCTUnwrap(ScreeningRecord.find(id, in: store.myData), why)
            let history = store.myData?.screeningHistory?.value?[id]
            XCTAssertEqual(screening.sheet(history).latest?.date, newer, "\(why): the sheet has a latest test")
            XCTAssertEqual(screening.dateField != nil, asks, "\(why): whether the form asks the date")
            XCTAssertEqual(screening.latestLine(history), asks ? nil : "\(ScreeningRecord.shortMonth(newer)) · Awaiting results", why)
        }
    }
}
