import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-04 AC11 design shots: Show All Data with "Change this test's date", the move sheet with a
/// preview, and one with a clash, at a small phone's width (375 pt), light and dark, and the clash
/// once at an accessibility text size. Opt-in: TEST_RUNNER_MOVE_SHOTS=<folder> writes the PNGs there;
/// any other run skips. A made-up record in a temporary folder; no server.
@MainActor
final class MoveTestShots: XCTestCase {
    func testShootTheMoveScreens_US04_AC11() async throws {
        guard let folder = ProcessInfo.processInfo.environment["MOVE_SHOTS"] else {
            throw XCTSkip("Set TEST_RUNNER_MOVE_SHOTS=<folder> to write the design shots.")
        }
        let records = FileManager.default.temporaryDirectory.appending(path: "Move Shots \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: records, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: records) }
        UnitChoices().save()
        let store = try RecordStore(folder: records, engine: HealthEngine(), deviceId: "shots")
        await XCTAssertSaved(await store.apply(.units("si")))
        for (metric, value, day) in [("weight", 80.0, "2024-03-12"), ("ldl", 3.2, "2024-03-12"), ("hdl", 1.4, "2024-03-12"),
                                     ("psa", 1.1, "2024-03-12"), ("ldl", 2.9, "2024-02-21"), ("ldl", 2.7, "2023-09-04")] {
            await XCTAssertSaved(await store.apply(.add(metric: metric, value: value, day: day)))
        }
        let row = try XCTUnwrap(store.myData?.bloodTests.first { $0.metric == "ldl" })
        _ = await store.chart(for: "ldl")
        let eligible = await store.moveEligible()
        let title = try XCTUnwrap(eligible?.title)

        func sheet(_ day: String) async -> some View {
            let model = MoveTestModel(store: store, source: "2024-03-12", seen: store.screen)
            model.pick(day)
            await model.refresh()
            return MoveTestSheet(model: model, title: title) { _ in }
        }
        let history = NavigationStack { AllDataView(store: store, row: row) { $0 } }
        let preview = await sheet("2024-02-20")
        let clash = await sheet("2024-02-21")
        let shots: [(String, AnyView, UIUserInterfaceStyle, DynamicTypeSize)] = [
            ("history-light", AnyView(history), .light, .large), ("history-dark", AnyView(history), .dark, .large),
            ("preview-light", AnyView(preview), .light, .large), ("preview-dark", AnyView(preview), .dark, .large),
            ("clash-light", AnyView(clash), .light, .large), ("clash-dark", AnyView(clash), .dark, .large),
            ("clash-light-ax3", AnyView(clash), .light, .accessibility3),
        ]
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        for (name, page, style, size) in shots {
            let host = UIHostingController(rootView: page.environment(store).dynamicTypeSize(size))
            let window = UIWindow(windowScene: scene)
            window.frame = CGRect(x: 0, y: 0, width: 375, height: 812)
            window.overrideUserInterfaceStyle = style
            window.rootViewController = host
            window.isHidden = false
            try await Task.sleep(for: .seconds(2))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
                _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: folder).appending(path: "move-\(name).png"))
            window.isHidden = true
        }
    }
}
