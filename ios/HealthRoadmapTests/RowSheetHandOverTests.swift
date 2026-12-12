import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-73 AC17: My health's row sheets share one host and one named state. A row tapped while another row's sheet is
/// still sliding away opens its own sheet; nothing is left named as up with no sheet on screen. Hosted in a real
/// window, the sheets driven through `MyDataView.transition` as MyDataView drives them.
@MainActor
final class RowSheetHandOverTests: XCTestCase {
    @Observable final class Page {
        var presented = MyDataView.Presented()
        var closes = 0
        func send(_ event: MyDataView.Event) { presented = MyDataView.transition(presented, event) }
    }

    private static let creatine = SupplementsView.Row(key: "creatine", name: "Creatine", dose: nil, unit: nil, startedDay: "2026-12-01")
    private static let statin = MyData.MedicineRow(key: "statin", topic: "cholesterol", label: "Statin", status: nil, summary: nil,
                                                   drug: nil, dose: nil, choices: [], typedDose: false)

    private struct Host: View {
        let page: Page

        private func item<Item: Identifiable>(_ shown: MyDataView.Shown, _ pick: @escaping (MyDataView.Up) -> Item?) -> Binding<Item?> {
            Binding(get: { pick(page.presented.up) }, set: { if $0 == nil { page.send(.closed(shown)) } })
        }

        var body: some View {
            let _ = page.presented.up.shown
            Color.clear
                .sheet(item: item(.supplement) { if case .supplement(let row) = $0 { row } else { nil } },
                       onDismiss: { page.closes += 1; page.send(.gone) }) { _ in Text("supplement") }
                .sheet(item: item(.medicine) { if case .medicine(let row) = $0 { row } else { nil } },
                       onDismiss: { page.closes += 1; page.send(.gone) }) { _ in Text("medicine") }
        }
    }

    /// Up to five seconds for `done`, checked every tenth of a second.
    private func wait(_ why: String, until done: () -> Bool) async throws {
        for _ in 0..<50 where !done() { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertTrue(done(), "\(why): timed out")
    }

    /// The second row is tapped at once, or 0.1 s or 0.25 s into the first sheet's slide away.
    func testARowTappedWhileAnotherSheetClosesOpensItsSheet_US73_AC17() async throws {
        for delay in [0, 100, 250] {
            let why = "tapped \(delay) ms into the close"
            let page = Page()
            let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
            let window = UIWindow(windowScene: scene)
            window.rootViewController = UIHostingController(rootView: Host(page: page))
            window.makeKeyAndVisible()
            defer { window.isHidden = true }

            page.send(.show(.supplement(Self.creatine)))
            try await wait("\(why): the supplement sheet") { window.rootViewController?.presentedViewController != nil }
            try await Task.sleep(for: .milliseconds(600))

            // Its close begins (Done, Save or a swipe sets the binding to nil), then a medicine row asks.
            page.send(.closed(.supplement))
            if delay > 0 { try await Task.sleep(for: .milliseconds(delay)) }
            page.send(.show(.medicine(Self.statin)))

            try await wait("\(why): the supplement sheet's close ran") { page.closes == 1 }
            try await Task.sleep(for: .seconds(1.5))
            XCTAssertEqual(page.presented.up.shown, .medicine, "\(why): the state names the medicine sheet")
            let shown = window.rootViewController?.presentedViewController
            XCTAssertNotNil(shown, "\(why): a sheet is on screen")
            XCTAssertEqual(shown?.isBeingDismissed, false, "\(why): and stays")
            window.rootViewController?.dismiss(animated: false)
            try await Task.sleep(for: .milliseconds(300))
        }
    }
}
