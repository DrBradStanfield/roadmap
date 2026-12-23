import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-82 AC13's dark design shots, from the real engine with a simulated Dropbox. Opt-in: TEST_RUNNER_INBOX_SHOTS=<folder>.
/// `InboxUITests` shoots the light and largest-text ones in the running app.
@MainActor
final class InboxShots: XCTestCase, CloudFixtures {
    func testShootTheInboxScreensDark_US82_AC13() async throws {
        guard let output = ProcessInfo.processInfo.environment["INBOX_SHOTS"] else { throw XCTSkip("Set TEST_RUNNER_INBOX_SHOTS=<folder>.") }
        let kit = try InboxKit(record: record(days: ["2026-10-01"], device: "web"))
        defer { kit.cleanUp() }
        kit.add(1, 2)
        let (store, sync, inbox) = try kit.launch()
        await sync.start()
        await inbox.run(.auto)

        func settings() -> AnyView {
            AnyView(NavigationStack { List { InboxSection(inbox: inbox) }.navigationTitle("Settings").navigationBarTitleDisplayMode(.inline) })
        }
        func line() throws -> AnyView {
            let line = try XCTUnwrap(inbox.view?.line)
            return AnyView(NavigationStack { List { InboxNotice(line: line, busy: false) { _ in } }.navigationTitle("My health") })
        }
        try await shoot("1-switch-off-dark", settings(), to: output)
        try await shoot("2-card-dark", AnyView(InboxCard(consent: XCTUnwrap(inbox.view?.consent)) {}), to: output)
        try await shoot("3-chooser-dark", AnyView(LabUploadSheet(engine: store.engine, store: store).environment(inbox)), to: output)
        await inbox.run(.enable)
        try await shoot("5-switch-on-dark", settings(), to: output)
        try await shoot("4-line-backlog-dark", line(), to: output)
        await inbox.run(.line("press"))
        try await shoot("7-line-review-dark", line(), to: output)
        let review = try await kit.review(inbox)
        try await shoot("8-review-dark", AnyView(LabUploadSheet(engine: store.engine, store: store, review: review).environment(inbox)), to: output)
    }

    private func shoot(_ name: String, _ page: AnyView, to folder: String) async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(rootView: page)
        window.isHidden = false
        try await Task.sleep(for: .seconds(1))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: folder).appending(path: "\(name).png"))
        window.isHidden = true
    }
}
