import SwiftUI
import XCTest
@testable import HealthRoadmap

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
                // The add sheet's result list is independent of the history.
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
                let record = try XCTUnwrap(ScreeningRecord.find(screening.id, in: store.myData))
                let history = store.myData?.screeningHistory?.value?[screening.id] ?? []
                let marked = try XCTUnwrap(history.first { $0.current == true }, "\(screening.id): a current test")
                XCTAssertEqual(record.summary(history), record.line(marked, dateFirst: false))
                XCTAssertTrue(record.summary(history)?.contains(ScreeningRecord.shortMonth(marked.date)) == true)
            }
        }
        XCTAssertGreaterThanOrEqual(checked, 90, "the table ran (99 rows at the time of writing)")
    }

    func testACervicalResultPastTheUpperAgeReadsWithItsMethod_US77_AC23() async throws {
        let store = try RecordStore(folder: folder, engine: try HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1960, birthMonth: 4, height: 165)))
        let month = try XCTUnwrap(store.myData?.months.past.dropLast(24).last)
        await XCTAssertSaved(await store.apply(.screeningTest(screening: "cervical", method: "hpv_every_5yr", date: month, result: "awaiting")))
        let cervical = try XCTUnwrap(ScreeningRecord.find("cervical", in: store.myData))
        let hpv = try XCTUnwrap(cervical.methods.first { $0.value == "hpv_every_5yr" }, "a stored test keeps the question at 66 (US-07 AC1g)")
        let entry = try XCTUnwrap(store.myData?.screeningHistory?.value?["cervical"]?.first)
        XCTAssertEqual(cervical.line(entry, dateFirst: true), "\(ScreeningRecord.shortMonth(month)) · \(hpv.label) · Awaiting results")
    }

    func testTheAgreedAnswerIsTakenOnlyForTheTestOnScreen_US07_AC1l() async throws {
        let store = try RecordStore(folder: folder, engine: try HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 4, height: 165)))
        let months = try XCTUnwrap(store.myData?.months.past)
        func add(_ month: String) async { await XCTAssertSaved(await store.apply(.screeningTest(screening: "colorectal", method: "fit_annual", date: month, result: "abnormal"))) }
        func onScreen() throws -> ScreeningRecord { try XCTUnwrap(ScreeningRecord.find("colorectal", in: store.myData)) }
        func question(_ screening: ScreeningRecord) throws -> FormField { try XCTUnwrap(screening.fields.first { $0.key == "colorectal_followup_status" }) }
        await add(try XCTUnwrap(months.dropLast(3).last))
        let old = try onScreen()
        await add(try XCTUnwrap(months.last))

        let refused = await store.apply(old.answer(try question(old), "agreed_not_having"))
        XCTAssertEqual(refused, .refused(message: RecordStore.recordChanged, existingId: nil), "the words the app already has")
        let redrawn = try onScreen()
        let open = try question(redrawn)
        XCTAssertEqual([redrawn.value(redrawn.dateField), redrawn.value(open)], [months.last, ""], "the newer test, its question open")

        await XCTAssertSaved(await store.apply(redrawn.answer(open, "agreed_not_having")))
        let after = try onScreen()
        XCTAssertEqual(after.value(try question(after)), "agreed_not_having")
        let bleeding = ScreeningRecord(group: FormGroup(id: "endometrial", title: "", notes: [], fields: []))
        XCTAssertEqual(bleeding.answer(open, "no"), .form(.screening(key: "colorectal_followup_status", value: "no")), "no test, nothing seen")
    }

    /// A rebuilt menu closes if it is open. An answer or another change to the record keeps the menu it has.
    func testOnlyAnotherTestRebuildsTheAnswerMenu_US07_AC1l() async throws {
        let store = try RecordStore(folder: folder, engine: try HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 4, height: 165)))
        let months = try XCTUnwrap(store.myData?.months.past)
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
        defer { window.isHidden = true }
        window.rootViewController = UIHostingController(rootView: ScreeningSheet(store: store, screeningId: "colorectal", tests: .history(store: store, saved: { $0 }), saved: { $0 }, suggestions: [], openPSA: {}))
        window.makeKeyAndVisible()
        func menus(_ view: UIView) -> [UIButton] { view.isHidden ? [] : view.subviews.flatMap(menus) + [view as? UIButton].compactMap(\.self).filter(\.showsMenuAsPrimaryAction) }
        func menu(after edit: RecordEdit) async throws -> UIButton {
            await XCTAssertSaved(await store.apply(edit))
            try await Task.sleep(for: .seconds(1))
            XCTAssertEqual(menus(window).count, 1, "one question with a menu")
            return try XCTUnwrap(menus(window).first)
        }
        func test(_ screening: String, _ method: String, back: Int) -> RecordEdit { .screeningTest(screening: screening, method: method, date: months[months.count - 1 - back], result: "abnormal") }
        let method = try await menu(after: .profile(sex: "female", birthYear: 1970, birthMonth: 4, height: 166))
        let picked = try await menu(after: .form(.screening(key: "colorectal_method", value: "fit_annual")))
        XCTAssertTrue(picked === method, "the method question keeps its menu when it is answered")
        let followup = try await menu(after: test("colorectal", "fit_annual", back: 3))
        for same in [.form(.screening(key: "colorectal_followup_status", value: "scheduled")), test("colorectal", "fit_annual", back: 30), test("breast", "annual", back: 0)] {
            let kept = try await menu(after: same)
            XCTAssertTrue(kept === followup, "\(same)")
        }
        let newer = try await menu(after: test("colorectal", "fit_annual", back: 0))
        XCTAssertFalse(newer === followup, "another test")
    }

    /// `logged` is false for a test known only from the form's answers, which has no row id.
    func testTheTestFormSavesOnlyIntoTheRecordItOpenedOn_US77_AC10c() async throws {
        let profile = RecordEdit.profile(sex: "female", birthYear: 1970, birthMonth: 4, height: 165)
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
        defer { window.isHidden = true }
        for change in ["own save", "sync", "units", "erase"] {
            for (action, logged) in [("add", true), ("correct", true), ("remove", true), ("correct", false), ("remove", false)] {
                let why = "\(action) after \(change), \(logged ? "logged" : "answers only")"
                let place = folder.appending(path: why)
                try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
                let engine = try HealthEngine()
                let store = try RecordStore(folder: place, engine: engine, deviceId: "test")
                await XCTAssertSaved(await store.apply(profile))
                let months = try XCTUnwrap(store.myData?.months.past)
                func row(_ screening: String, _ method: String, back: Int) -> RecordEdit { .screeningTest(screening: screening, method: method, date: months[months.count - 1 - back], result: "normal") }
                let answers = [("method", "fit_annual"), ("last_date", months[months.count - 7]), ("result", "normal")].map { RecordEdit.form(.screening(key: "colorectal_\($0.0)", value: $0.1)) }
                let held = logged ? [row("colorectal", "fit_annual", back: 6)] : answers
                for edit in held { await XCTAssertSaved(await store.apply(edit)) }
                let screening = try XCTUnwrap(ScreeningRecord.find("colorectal", in: store.myData))
                let old = try XCTUnwrap(store.myData?.screeningHistory?.value?["colorectal"]?.first).test
                XCTAssertEqual(old.id != nil, logged, why)
                let new = ScreeningTest(method: "fit_annual", date: months[months.count - 1], result: "normal")
                let tests = ScreeningTests.history(store: store, saved: { $0 })
                /// Another device's record lands on this one.
                func land(_ edits: [RecordEdit], on record: String) async throws {
                    var next = record
                    for edit in edits { next = try await engine.apply(edit, to: next, now: .now, deviceId: "web").record ?? next }
                    try Data(next.utf8).write(to: store.file)
                    await store.showPhone().value
                }
                let form = RecordScreeningTestView(store: store, screeningId: "colorectal", tests: tests, saved: { $0 }, editing: action == "add" ? nil : old)
                window.rootViewController = UIHostingController(rootView: NavigationStack { form }.environment(store))
                window.makeKeyAndVisible()
                try await Task.sleep(for: .milliseconds(500))
                switch change {
                case "own save": await XCTAssertSaved(await store.apply(logged ? row("colorectal", "fit_annual", back: 3) : row("breast", "annual", back: 3)), why)
                case "sync": try await land([row("breast", "annual", back: 3), .add(metric: "weight", value: 80, day: "2026-10-02")], on: store.recordJSON)
                case "units": try await land([.units("conventional")], on: store.recordJSON)
                default: try await land([profile] + held, on: try await engine.eraseOnPhone(recordJSON: store.recordJSON, historyJSON: nil, now: .now, deviceId: "web").record)
                }
                let before = store.recordJSON
                let result = switch action {
                case "add": await tests.record(screening, new)
                case "correct": await tests.correct(screening, old, new)
                default: await tests.retract(screening, old)
                }
                guard change == "erase" else { XCTAssertEqual(result, .saved(), why); continue }
                XCTAssertEqual(result, .refused(message: RecordStore.recordChanged, existingId: nil), why)
                XCTAssertTrue(store.recordJSON == before, "\(why): nothing written")
                window.rootViewController = UIViewController()
                try await Task.sleep(for: .milliseconds(500))
                XCTAssertNil(store.pinned, "\(why): the closed form lets the record go")
                await XCTAssertSaved(await tests.record(screening, new), "\(why): the next form saves")
            }
        }
    }

    func testTheLatestTestKeepsALineWhenTheFormNoLongerAsks_US77_AC10() async throws {
        let year = Calendar(identifier: .gregorian).component(.year, from: .now)
        for (id, method, age) in [("cervical", "hpv_every_5yr", 66), ("colorectal", "fit_annual", 80),
                                  ("cervical", "hpv_every_5yr", 50), ("colorectal", "fit_annual", 50)] {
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
            XCTAssertNotNil(screening.dateField, "\(why): a stored test keeps the date question (US-07 AC1g)")
            XCTAssertNil(screening.latestLine(history), why)
            let unasked = ScreeningRecord(group: FormGroup(id: id, title: "", notes: [], fields: []))
            XCTAssertEqual(unasked.latestLine(history), "\(ScreeningRecord.shortMonth(newer)) · Awaiting results", why)
        }
    }
}
