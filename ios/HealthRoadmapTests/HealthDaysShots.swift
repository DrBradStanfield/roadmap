import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-81 design shots: the card, the take-over card and the switch in Settings, light and dark and at a large text
/// size, at a small phone's width. Opt-in: TEST_RUNNER_HEALTH_DAYS_SHOTS=<folder>. No HealthKit, cloud or server.
@MainActor
final class HealthDaysShots: XCTestCase {
    private struct Door: HealthDaysDoor {
        let status: AppleHealthDaysAnswer
        let turnsOff: Bool
        func healthDays(_ request: HealthDaysRequest) async throws -> AppleHealthDaysAnswer? {
            switch request {
            case .status: status
            case .turnOff: turnsOff ? .off : nil
            case .turnOn, .takeOver, .save, .erase: .mine
            }
        }
    }

    func testShootTheHealthDaysScreens_US81_AC5() async throws {
        guard let output = ProcessInfo.processInfo.environment["HEALTH_DAYS_SHOTS"] else {
            throw XCTSkip("Set TEST_RUNNER_HEALTH_DAYS_SHOTS=<folder> to write the design shots.")
        }
        let folder = FileManager.default.temporaryDirectory.appending(path: "Health Days Shots \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let suite = "HealthDaysShots-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        defer {
            tokens.delete(.dropbox)
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: folder)
        }
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        try Data("account-a".utf8).write(to: folder.appending(path: "sync-account"))
        let dropbox = CloudSyncTests.FakeDropbox()
        StubHTTP.handler = { dropbox.answer($0) }
        let engine = try HealthEngine(session: StubHTTP.session())
        let json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web", locale: Locale(identifier: "en-NZ"), timeZone: .gmt) }
        dropbox.put(try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any])
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "shots")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        let live = LiveHealth(store: FakeLiveStore(due: false))
        let memory = HealthSyncMemory(defaults: defaults)
        memory.connected = true
        let health = AppleHealthSync(store: store, engine: engine, client: FakeHealthStore(), memory: memory, live: live)
        await health.refresh()

        func days(_ status: AppleHealthDaysAnswer, turnsOff: Bool = true) -> AppleHealthDays {
            AppleHealthDays(store: store, sync: sync, live: live, door: Door(status: status, turnsOff: turnsOff), memory: HealthDaysMemory(defaults: defaults))
        }
        func card(_ days: AppleHealthDays) -> AnyView {
            AnyView(HealthDaysCard(days: days, offer: days.phase.offer ?? .save, provider: .dropbox))
        }
        func settings(_ days: AppleHealthDays) -> AnyView {
            AnyView(NavigationStack { List { AppleHealthSection() }.navigationTitle("Settings").navigationBarTitleDisplayMode(.inline) }
                .environment(days).environment(health).environment(live))
        }
        let (first, other, off, on) = (days(.off), days(.other), days(.off), days(.off, turnsOff: false))
        await first.turn(true)
        await other.turn(true)
        await on.turn(true)
        await on.agree()
        let failed = days(.off, turnsOff: false)
        await failed.turn(false)

        let screens = [("card", card(first)), ("takeover", card(other)), ("switch-off", settings(off)), ("switch-on", settings(on)), ("switch-failed", settings(failed))]
        let looks: [(String, UIUserInterfaceStyle, DynamicTypeSize)] = [("light", .light, .large), ("dark", .dark, .large), ("light-ax3", .light, .accessibility3)]
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        for (name, page) in screens {
            for (look, style, size) in looks {
                let window = UIWindow(windowScene: scene)
                window.frame = CGRect(x: 0, y: 0, width: 375, height: 812)
                window.overrideUserInterfaceStyle = style
                window.rootViewController = UIHostingController(rootView: page.dynamicTypeSize(size))
                window.isHidden = false
                try await Task.sleep(for: .seconds(1))
                let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
                try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: output).appending(path: "\(name)-\(look).png"))
                window.isHidden = true
            }
        }
    }
}
