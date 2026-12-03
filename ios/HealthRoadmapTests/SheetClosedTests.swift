import SwiftUI
import XCTest
@testable import HealthRoadmap

/// S65 (US-25 AC16d): a sheet opened with `closeAsksOffer` runs RootView's `sheetClosed` once it
/// has closed, never while it opens, and passes its offer choice. Hosted in a real window, so the
/// close is SwiftUI's own onDismiss.
@MainActor
final class SheetClosedTests: XCTestCase {
    // Not private: the @Observable macro's extension cannot see a private class.
    @Observable final class Shown {
        var up = false
        var item: Item?
    }

    struct Item: Identifiable { let id = 1 }

    private struct Host: View {
        let shown: Shown
        let byItem: Bool
        let asksOffer: Bool

        var body: some View {
            @Bindable var shown = shown
            // Read here, so the host redraws when the test opens or closes the sheet.
            let _ = (shown.up, shown.item?.id)
            if byItem {
                Color.clear.sheet(item: $shown.item, closeAsksOffer: asksOffer) { _ in Text("sheet") }
            } else {
                Color.clear.sheet(isPresented: $shown.up, closeAsksOffer: asksOffer) { Text("sheet") }
            }
        }
    }

    func testASheetsCloseRunsTheActionWithItsOfferChoice_US25_AC16d() async throws {
        for byItem in [false, true] {
            for asksOffer in [false, true] {
                let why = "byItem \(byItem) x asksOffer \(asksOffer)"
                let shown = Shown()
                var heard: [Bool] = []
                let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
                let window = UIWindow(windowScene: scene)
                window.rootViewController = UIHostingController(rootView: Host(shown: shown, byItem: byItem, asksOffer: asksOffer)
                    .environment(\.sheetClosed, SheetClosed { heard.append($0) }))
                window.makeKeyAndVisible()
                defer { window.isHidden = true }

                if byItem { shown.item = Item() } else { shown.up = true }
                try await wait(why) { window.rootViewController?.presentedViewController != nil }
                XCTAssertEqual(heard, [], "\(why): opening runs nothing")

                if byItem { shown.item = nil } else { shown.up = false }
                try await wait(why) { !heard.isEmpty }
                XCTAssertEqual(heard, [asksOffer], "\(why): the close runs the action once, with its offer choice")
                XCTAssertNil(window.rootViewController?.presentedViewController, "\(why): run once the sheet has gone")
            }
        }
    }

    /// Up to five seconds for `done`, checked every tenth of a second.
    private func wait(_ why: String, until done: () -> Bool) async throws {
        for _ in 0..<50 where !done() { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertTrue(done(), "\(why): timed out")
    }
}
