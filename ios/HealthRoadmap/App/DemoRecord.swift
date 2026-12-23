#if DEBUG
import Foundation
import UserNotifications

/// DEBUG only, never in a release build: with `--demo-record`, the app runs on a sample
/// record in Application Support/Demo, so Chat can be filmed on a real iPhone without its
/// owner's record. Nothing reads or writes the Record folder, the cloud's Keychain tokens,
/// Apple Health, the kept Health readings or the phone's notifications, and the app's settings
/// (first-run flags, AI consent, units, prompts) live in their own defaults (UserDefaults.app),
/// so the phone's own are never written. TipKit keeps its store in the Demo folder.
enum DemoRecord {
    static let argument = "--demo-record"
    /// Read once per launch; a test sets it. In the simulator, a launch with the flag also keeps demo mode for later
    /// launches from the home screen (Brad 2026-12-09), until the app is reinstalled or its settings are cleared;
    /// never under XCTest, never on a device.
    nonisolated(unsafe) static var isOn: Bool = {
        let flagged = ProcessInfo.processInfo.arguments.contains(argument)
        #if targetEnvironment(simulator)
        guard ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil else { return flagged }
        if flagged { UserDefaults.standard.set(true, forKey: stickyKey) }
        return flagged || UserDefaults.standard.bool(forKey: stickyKey)
        #else
        return flagged
        #endif
    }()
    /// The simulator's note that demo mode was started with the flag.
    static let stickyKey = "demo-record-sticky"
    /// With `--demo-live-health` too, US-56's cards read the simulator's Health store (seeded by
    /// `--seed-live-health`), so a demo record shows them. The record itself still never touches Health.
    static let liveHealthArgument = "--demo-live-health"
    /// In the simulator it is kept for later launches from the home screen too, as the demo flag is.
    static let keepsLiveHealth: Bool = {
        let flagged = ProcessInfo.processInfo.arguments.contains(liveHealthArgument)
        #if targetEnvironment(simulator)
        guard ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil else { return flagged }
        if flagged { UserDefaults.standard.set(true, forKey: "demo-live-health-sticky") }
        return flagged || UserDefaults.standard.bool(forKey: "demo-live-health-sticky")
        #else
        return flagged
        #endif
    }()

    /// Application Support/Demo in demo mode, else the record's own folder.
    nonisolated static func recordFolder(in base: URL = .applicationSupportDirectory) throws -> URL {
        try RecordStore.appFolder(in: base, named: isOn ? (unreadable ? "Demo Unreadable" : DemoInbox.isOn ? DemoInbox.folder : "Demo") : "Record")
    }

    /// With `--unreadable-record` too, the record is a newer app's file, written at each launch in its
    /// own folder so the demo record stays as it was: My health cannot open it (UI test, US-11 H114).
    /// With `--uninterpretable-record` instead, the file there is not JSON at all (UI test, US-25 AC68).
    nonisolated static var unreadable: Bool { ProcessInfo.processInfo.arguments.contains("--unreadable-record") || uninterpretable }
    nonisolated static var uninterpretable: Bool { ProcessInfo.processInfo.arguments.contains("--uninterpretable-record") }
    nonisolated static func writeUnreadable(in folder: URL) throws {
        guard isOn, unreadable else { return }
        let bytes = uninterpretable ? "not a record" : #"{"schemaVersion": 999, "measurements": []}"#
        try Data(bytes.utf8).write(to: RecordStore.file(in: folder))
    }

    /// With `--demo-sample` too, an empty Demo folder gets the synthetic record (DemoSample.swift), so the
    /// screens are filled. A record already there is kept: the sample is written once. Under a UI test
    /// (`--ui-testing`) it is written at every launch, so each test starts on the sample, whatever ran before.
    nonisolated static func writeSample(in folder: URL) throws {
        let arguments = ProcessInfo.processInfo.arguments
        guard isOn, !unreadable, arguments.contains(DemoSample.argument) else { return }
        let file = RecordStore.file(in: folder)
        guard arguments.contains(Analytics.uiTestingArgument) || !FileManager.default.fileExists(atPath: file.path) else { return }
        try Data(DemoSample.json.utf8).write(to: file)
    }

    static let suite = "demo-record"
    /// UserDefaults.app in demo mode: welcome and questions done, every settings write kept here.
    /// Set in this suite, never registered: the registration domain is the whole process's, so
    /// every other suite would read them too (FirstRunTests failed after DemoRecordTests).
    static var defaults: UserDefaults {
        let defaults = UserDefaults(suiteName: suite)!
        for key in ["welcomed", "onboarded"] where defaults.object(forKey: key) == nil { defaults.set(true, forKey: key) }
        return defaults
    }

    /// With `--slow-erase`, an erase waits 4 s first, so a UI test can swipe at Settings mid-erase (US-25 AC16d).
    static func slowErase() async {
        guard ProcessInfo.processInfo.arguments.contains("--slow-erase") else { return }
        try? await Task.sleep(for: .seconds(4))
    }

    /// With `--remote-erase-after <seconds>` under `--ui-testing`, the demo record is erased as another
    /// device erases it, that many seconds after launch: the engine erases the file's record and it is
    /// written, then the store reads the file again as a Disconnect's copy-down lands (showPhone). No
    /// eraser runs here, so RootView meets an erase it did not make (UI test, US-25 AC16d, S16, S65).
    @MainActor static func remoteEraseIfAsked(_ store: RecordStore) async {
        let arguments = ProcessInfo.processInfo.arguments
        guard isOn, arguments.contains(Analytics.uiTestingArgument),
              let at = arguments.firstIndex(of: "--remote-erase-after"), arguments.indices.contains(at + 1),
              let seconds = Double(arguments[at + 1]) else { return }
        try? await Task.sleep(for: .seconds(seconds))
        let (file, deviceId) = (store.file, store.deviceId)
        guard let erased = try? await store.engine.perform({
            try $0.readForErase(file, historyJSON: nil, deviceId: deviceId, readable: true, phoneOnly: true, confirmed: nil).record
        }) else { return }
        try? Data(erased.utf8).write(to: file, options: .atomic)
        await store.showPhone().value
    }

    /// A Keychain service no sign-in ever wrote: the cloud's tokens are never read.
    static let tokens = TokenStore(service: "com.drstanfield.healthroadmap.oauth.demo")
}

/// The demo uses fictional records only when requested so it never touches the phone's Health.
extension DemoRecord {
    static let healthRecordsArgument = "--demo-health-records"
    static let emptyHealthRecordsArgument = "--demo-health-records-empty"

    @MainActor static func health(arguments: [String] = ProcessInfo.processInfo.arguments) -> HealthStoreClient {
        if arguments.contains(healthRecordsArgument) { return DemoHealthRecords(records: DemoHealthRecords.labResults, medicines: DemoHealthRecords.orders) }
        if arguments.contains(emptyHealthRecordsArgument) { return DemoHealthRecords(records: []) }
        if arguments.contains("--demo-health-records-unreadable") {
            return DemoHealthRecords(records: [HealthRecord(sourceId: "demo", resourceType: "Observation", fhirVersion: "4.0.1",
                                                           json: #"{"resourceType":"Observation","id":"unknown","status":"final"}"#)])
        }
        return NoHealth()
    }
}

/// Health Records with no HealthKit behind it: no vitals, nothing written, the same lab results
/// handed over on every read, as a provider's account keeps them (the record's dedup keeps one copy).
@MainActor
final class DemoHealthRecords: HealthStoreClient {
    let records: [HealthRecord]
    let medicines: [HealthRecord]
    init(records: [HealthRecord], medicines: [HealthRecord] = []) {
        self.records = records
        self.medicines = medicines
    }

    // The sample already holds atorvastatin and semaglutide. Different medicines
    // let the demo show both replacements and the existing answers.
    static let orders: [HealthRecord] = [
        ("demo-tablet", "Rosuvastatin 10 mg tablet", "One daily"),
        ("demo-pen", "Tirzepatide injection pen", "Weekly"),
        ("demo-other", "Metformin", "With food")
    ].map { id, name, directions in
        let json = """
        {"resourceType":"MedicationRequest","id":"\(id)","status":"active","intent":"order",
        "authoredOn":"2026-12-02","medicationCodeableConcept":{"text":"\(name)"},
        "dosageInstruction":[{"text":"\(directions)"}]}
        """
        return HealthRecord(sourceId: "demo", resourceType: "MedicationRequest", fhirVersion: "4.0.1", json: json)
    } + [
        // A dated end after the sample's typed answer can ask the stop question.
        HealthRecord(sourceId: "demo", resourceType: "MedicationOrder", fhirVersion: "1.0.2", json: """
        {"resourceType":"MedicationOrder","id":"demo-past","status":"stopped","dateEnded":"2026-12-03",
        "medicationCodeableConcept":{"text":"Ezetimibe"}}
        """)
    ]

    /// An LDL, an HbA1c and a creatinine, fictional values, in the shape of AppleHealthRecordsTests' `hba1c` fixture.
    static let labResults: [HealthRecord] = [
        ("demo-ldl", "13457-7", "2.6", "mmol/L"), ("demo-hba1c", "4548-4", "5.4", "%"), ("demo-creatinine", "2160-0", "80", "umol/L"),
    ].map { id, loinc, value, unit in
        let json = """
        {"resourceType":"Observation","id":"\(id)","meta":{"versionId":"1"},"status":"final",\
        "code":{"coding":[{"system":"http://loinc.org","code":"\(loinc)"}]},\
        "effectiveDateTime":"2026-12-01T09:00:00Z",\
        "valueQuantity":{"value":\(value),"unit":"\(unit)"}}
        """
        return HealthRecord(sourceId: "com.apple.health.clinical.demo|Demo Clinic", resourceType: "Observation", fhirVersion: "4.0.1", json: json)
    }

    let isAvailable = true
    let supportsHealthRecords = true
    func requestAuthorization() async throws -> Set<ClinicalKind> { [] }
    func requestRecords(_ kinds: Set<ClinicalKind>) async throws -> Set<ClinicalKind> { [] }
    func samples(of kind: HealthKind, after anchor: Data?) async throws -> HealthBatch { HealthBatch(samples: [], anchor: nil) }
    private(set) var recordReads = 0
    func records(_ kind: ClinicalKind, after anchor: Data?) async throws -> HealthRecordBatch {
        if kind == .medicines { return HealthRecordBatch(records: medicines, anchor: Data("demo".utf8)) }
        recordReads += 1
        return HealthRecordBatch(records: records, anchor: Data("demo".utf8))
    }
    func canWrite(_ kind: HealthKind) -> Bool { false }
    func save(_ write: HealthWrite) async throws {}
    func observe(_ kinds: [HealthKind], onChange: @escaping @MainActor () async -> Void) {}
    func stopObserving() {}
    func deleteOwnSamples() async throws -> Set<HealthKind> { [] }
    func deleteSamples(syncIds: [String]) async throws -> HealthDeletion { HealthDeletion(deleted: [], asked: []) }
    func characteristics() -> HealthCharacteristics { .none }
}

/// Apple Health, absent: AppleHealthSync shows it unavailable and never observes, reads or writes.
@MainActor
final class NoHealth: HealthStoreClient {
    let isAvailable = false
    let supportsHealthRecords = false
    func requestAuthorization() async throws -> Set<ClinicalKind> { [] }
    func requestRecords(_ kinds: Set<ClinicalKind>) async throws -> Set<ClinicalKind> { [] }
    func samples(of kind: HealthKind, after anchor: Data?) async throws -> HealthBatch { HealthBatch(samples: [], anchor: nil) }
    func records(_ kind: ClinicalKind, after anchor: Data?) async throws -> HealthRecordBatch { HealthRecordBatch(records: [], anchor: nil) }
    func canWrite(_ kind: HealthKind) -> Bool { false }
    func save(_ write: HealthWrite) async throws {}
    func observe(_ kinds: [HealthKind], onChange: @escaping @MainActor () async -> Void) {}
    func stopObserving() {}
    func deleteOwnSamples() async throws -> Set<HealthKind> { [] }
    func deleteSamples(syncIds: [String]) async throws -> HealthDeletion { HealthDeletion(deleted: [], asked: []) }
    func characteristics() -> HealthCharacteristics { .none }
}

/// US-56's cards, absent: LiveHealth is unavailable, so it reads no kept file and queries nothing.
struct NoLiveHealth: LiveHealthStore {
    let isAvailable = false
    func needsRequest() async throws -> Bool { false }
    func points(_ metric: LiveMetric, from start: Date, to end: Date, every component: Calendar.Component) async throws -> [LivePoint] { [] }
    func days(_ metric: LiveMetric, from start: Date, to end: Date, anchor: Date) async throws -> [LivePoint] { [] }
    func latest(_ metric: LiveMetric) async throws -> (value: Double?, date: Date)? { nil }
    func sleep(from start: Date, to end: Date) async throws -> [SleepSegment] { [] }
    func earliest(_ metric: LiveMetric) async throws -> Date? { nil }
    func changes(_ metric: LiveMetric, after anchor: Data?, from start: Date?) async throws -> LiveChanges { LiveChanges() }
}

/// Notifications, absent: the phone's pending reminders are never listed, removed or added.
@MainActor
final class NoNotifications: NotificationScheduling {
    func requestPermission() async throws -> Bool { false }
    func permission() async -> NotificationPermission { .denied }
    func pendingIdentifiers() async -> [String] { [] }
    func removePending(_ identifiers: [String]) {}
    func add(_ request: UNNotificationRequest) async throws {}
}
#endif
