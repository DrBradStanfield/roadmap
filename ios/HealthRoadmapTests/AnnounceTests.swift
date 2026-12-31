import SwiftUI
import XCTest
@testable import HealthRoadmap

/// Shows a view in a window and keeps what VoiceOver would be told. VoiceOver itself is off.
@MainActor
final class Heard {
    private(set) var words: [String] = []
    private let window: UIWindow
    private let before = Announce.post

    init(_ view: some View) async throws {
        window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        Announce.post = { [weak self] in self?.words.append($0) }
        try await settle()
    }

    func settle() async throws { try await Task.sleep(for: .milliseconds(200)) }
    func stop() { (Announce.post, window.isHidden) = (before, true) }

    var sheet: UIViewController? { window.rootViewController?.presentedViewController }

    func open(_ sheet: some View, focused: Bool = true) async throws {
        window.rootViewController?.present(UIHostingController(rootView: sheet), animated: false)
        try await until { self.all(UITextField.self).first.map { $0.isFirstResponder || !focused } == true }
    }

    /// Types in the box at `index`, which takes the focus.
    func type(_ text: String, in index: Int) async throws {
        let box = all(UITextField.self)[index]
        box.becomeFirstResponder()
        try await settle()
        box.insertText(text)
        try await settle()
    }

    /// Cancel is the bar's first button and Save its last.
    func button(_ save: Bool) -> UIBarButtonItem? {
        let bar = all(UINavigationBar.self).first?.topItem
        let items = ((bar?.leadingItemGroups ?? []) + (bar?.trailingItemGroups ?? [])).flatMap(\.barButtonItems)
        return save ? items.last : items.first
    }

    /// A button that is off has no action. Both are off while a save runs.
    func tap(_ save: Bool) async throws {
        try await until { self.button(save)?.action != nil }
        let item = try XCTUnwrap(button(save))
        UIApplication.shared.sendAction(try XCTUnwrap(item.action), to: item.target, from: item, for: nil)
        try await settle()
        if !save { try await until { self.sheet == nil } }
        try await settle()
    }

    private func until(_ done: () -> Bool) async throws {
        for _ in 0..<50 where !done() { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertTrue(done(), "timed out")
    }

    private func all<V: UIView>(_ kind: V.Type) -> [V] {
        func under(_ view: UIView) -> [V] { (view as? V).map { [$0] } ?? view.subviews.flatMap(under) }
        return sheet.map { under($0.view) } ?? []
    }
}

@MainActor
final class AnnounceTests: XCTestCase {
    @Observable final class Shown { var state = SheetSave.State<SheetSave.NoHeld>.editing(message: nil) }

    private struct Host: View {
        let shown: Shown
        var body: some View { Color.clear.announces(shown.state.message) }
    }

    /// Each save is refused at once in the same words, the quickest a real one can be.
    func testWordsAreSpokenAsTheyAppearAndAgainOnASecondRefusal_US25_AC81() async throws {
        let shown = Shown(), heard = try await Heard(Host(shown: shown)), refused = RecordStore.recordChanged
        defer { heard.stop() }
        for words in ["Max 661 lbs", "Max 661 lbs", nil, "Max 661 lbs", "Min 45 lbs", nil] {
            shown.state = .editing(message: words)
            try await heard.settle()
        }
        for _ in 1...3 {
            SheetSave.submit(Binding(get: { shown.state }, set: { shown.state = $0 }), dismiss: {}) { .refused(message: refused, existingId: nil) }
            try await heard.settle()
        }
        XCTAssertEqual(heard.words, ["Max 661 lbs", "Max 661 lbs", "Min 45 lbs", refused, refused, refused])
    }

    /// The sheets themselves: a number typed in each box named, Save tapped, then Cancel. Nil saves: Save is off (US-02 AC26).
    func testASheetSaysEachRefusalAndNothingAsItIsCancelled_US25_AC81() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Announce \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        func entry(_ metric: String) throws -> AnyView {
            let row = try XCTUnwrap(store.myData?.vitals.first { $0.metric == metric })
            return AnyView(MetricEntrySheet(store: store, row: row, seen: store.screen) { $0 })
        }
        let stored = MetricHistory.Row(id: "r", value: "80/90", day: "2026-10-20", status: "active", current: true, correction: false, systolic: "80", diastolic: "90")
        let refusing = AnyView(BloodPressureSheet(store: store, seen: store.screen) { _ in .refused(message: "No.", existingId: nil) })
        let rows: [(String, sheet: AnyView, typed: [String], saves: Int?, said: [String])] = [
            ("half a weight", try entry("weight"), ["4"], 0, []),
            ("half a weight, saved twice", try entry("weight"), ["4"], 2, ["Min 20 kg", "Min 20 kg"]),
            ("too heavy", try entry("weight"), ["9999"], nil, ["Max 300 kg"]),
            ("half a pressure", try entry(MyData.bloodPressure), ["1"], 0, []),
            ("half a pressure, then the other box", try entry(MyData.bloodPressure), ["1", "8"], 0, ["Min 60 mmHg"]),
            ("a pressure refused twice", refusing, ["120", "80"], 2, ["No.", "No."]),
            ("a stored pressure upside down", AnyView(BloodPressureSheet(store: store, correcting: stored, seen: store.screen) { $0 }), [], 0, [BloodPressureSheet.pressureOrder]),
        ]
        for row in rows {
            let heard = try await Heard(Color.clear)
            defer { heard.stop() }
            try await heard.open(row.sheet)
            for (box, text) in row.typed.enumerated() { try await heard.type(text, in: box) }
            if row.saves == nil { XCTAssertFalse(try XCTUnwrap(heard.button(true)).isEnabled, row.0) }
            for _ in 0..<(row.saves ?? 0) { try await heard.tap(true) }
            try await heard.tap(false)
            XCTAssertEqual(heard.words, row.said, row.0)
        }
    }
}
