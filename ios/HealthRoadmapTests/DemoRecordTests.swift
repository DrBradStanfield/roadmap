import XCTest
@testable import HealthRoadmap

/// Demo mode keeps the owner's record out of Chat when filming on a real iPhone.
@MainActor
final class DemoRecordTests: XCTestCase {
    /// UI tests share this app's container. An erase can leave the demo suite in onboarding.
    override func setUp() async throws { Self.clearDemo() }

    override func tearDown() async throws {
        DemoRecord.isOn = false
        Self.clearDemo()
    }

    private static func clearDemo() {
        try? FileManager.default.removeItem(at: URL.applicationSupportDirectory.appending(path: "Demo", directoryHint: .isDirectory))
        UserDefaults.standard.removePersistentDomain(forName: DemoRecord.suite)
    }

    func testTheDemoRecordHasItsOwnFolder() throws {
        let base = FileManager.default.temporaryDirectory.appending(path: "Demo Record \(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: base) }
        DemoRecord.isOn = true
        XCTAssertEqual(try DemoRecord.recordFolder(in: base).lastPathComponent, "Demo")
        DemoRecord.isOn = false
        XCTAssertEqual(try DemoRecord.recordFolder(in: base).lastPathComponent, "Record")
    }

    func testDemoFirstRunFlagsNeverLeakToOtherSuites() {
        XCTAssertTrue(DemoRecord.defaults.bool(forKey: "onboarded"))
        let suite = "DemoRecordTests-\(UUID().uuidString)"
        let other = UserDefaults(suiteName: suite)!
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        XCTAssertNil(other.object(forKey: "welcomed"))
        XCTAssertNil(other.object(forKey: "onboarded"))
    }

    func testADemoLaunchDecidesTheTabs() {
        DemoRecord.isOn = true
        let launch = FirstRunKeys().launch(needsFlow: true, erasedElsewhere: false)
        XCTAssertEqual(Cover.transition(.deciding, .launched(launch)).0, .none)
    }

    func testDemoPartsStartNoSyncHealthOrReminders() async throws {
        DemoRecord.isOn = true
        let parts = try await AppParts.build(reminderTaps: ReminderTaps(), health: NoHealth())
        XCTAssertEqual(parts.store.file.deletingLastPathComponent().lastPathComponent, "Demo")
        XCTAssertNil(parts.sync.provider)
        await parts.sync.start()
        XCTAssertFalse(parts.sync.recordOpen)
        XCTAssertEqual(parts.sync.status, .onPhone)
        do {
            try await parts.sync.connect(.dropbox) { _, _ in
                XCTFail("a demo record never signs in")
                throw OAuthClient.Failure.cancelled
            }
            XCTFail("a demo record never connects")
        } catch OAuthClient.Failure.refused {}
        XCTAssertNil(parts.sync.provider)
        XCTAssertNotEqual(DemoRecord.tokens.service, TokenStore().service)
        XCTAssertEqual(parts.health.status, .unavailable)
        XCTAssertFalse(parts.live.available)
        XCTAssertTrue(parts.live.cards.isEmpty)
        await parts.reminders.refresh()
        XCTAssertEqual(parts.reminders.permission, .denied)
        XCTAssertTrue(DemoRecord.defaults.bool(forKey: "welcomed"))
        XCTAssertTrue(DemoRecord.defaults.bool(forKey: "onboarded"))
    }

    /// The phone's settings, including AI consent, must stay as they were.
    func testDemoSettingsNeverReachThePhonesDefaults() {
        XCTAssertTrue(UserDefaults.app === UserDefaults.standard)
        let keys = ["consent.chat.v2", "consent.labUpload.v1", "unitChoices.v1", "backup.saves",
                    "backup.promptShown", "review.daysWithSaves", "review.askedVersion", "appleHealth.connected"]
        let phone = { keys.map { UserDefaults.standard.object(forKey: $0) as? NSObject } }
        let before = phone()
        DemoRecord.isOn = true
        XCTAssertFalse(UserDefaults.app === UserDefaults.standard)
        AIConsent.chat.give()
        AIConsent.labUpload.give()
        UnitChoices().setting("hba1c", to: "conventional").save()
        let cloud = CloudPrompt()
        cloud.saved()
        cloud.shown()
        ReviewPrompt(version: "demo").recordChanged()
        HealthSyncMemory().connected = true
        let demo = DemoRecord.defaults
        XCTAssertTrue(AIConsent.chat.given)
        XCTAssertTrue(demo.bool(forKey: "consent.chat.v2"))
        XCTAssertTrue(demo.bool(forKey: "consent.labUpload.v1"))
        XCTAssertEqual(UnitChoices.saved().system(for: "hba1c", record: "si"), "conventional")
        XCTAssertNotNil(demo.dictionary(forKey: "unitChoices.v1"))
        XCTAssertEqual(demo.integer(forKey: "backup.saves"), 1)
        XCTAssertTrue(demo.bool(forKey: "backup.promptShown"))
        XCTAssertEqual(demo.stringArray(forKey: "review.daysWithSaves")?.count, 1)
        XCTAssertTrue(demo.bool(forKey: "appleHealth.connected"))
        AIConsent.chat.withdraw()
        XCTAssertFalse(demo.bool(forKey: "consent.chat.v2"))
        XCTAssertEqual(phone(), before)
    }
}
