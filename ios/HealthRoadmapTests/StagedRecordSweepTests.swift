import XCTest
@testable import HealthRoadmap

@MainActor
final class StagedRecordSweepTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Staged Record \(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func names(in folder: URL) throws -> Set<String> {
        Set(try FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false)))
    }

    private func put(_ names: some Sequence<String>, in folder: URL) throws {
        for name in names { try Data("x".utf8).write(to: folder.appending(path: name)) }
    }

    func testOnlyAStagedFirstRecordIsRemoved_US25_AC69a() throws {
        let id = UUID().uuidString
        let kept: Set = ["health-roadmap.json", "device-id", "chat-history.json", "inbox.json", "\(id).json", ".\(id)", ".\(id).json.bak", "..\(id).json",
                         ".\(UUID().uuidString.lowercased()).json", ".\(id.dropLast()).json", ".notes.json", "health-roadmap.json.bak-\(id).json"]
        try put(kept, in: folder)
        try put([".\(id).json", ".\(UUID().uuidString).json"], in: folder)
        let directory = ".\(UUID().uuidString).json", link = ".\(UUID().uuidString).json"
        try FileManager.default.createDirectory(at: folder.appending(path: directory), withIntermediateDirectories: false)
        try put(["inside"], in: folder.appending(path: directory))
        try FileManager.default.createSymbolicLink(at: folder.appending(path: link), withDestinationURL: folder.appending(path: "device-id"))
        RecordStore.sweepStaged(in: folder)
        XCTAssertEqual(try names(in: folder), kept.union([directory, link]))
        XCTAssertEqual(try names(in: folder.appending(path: directory)), ["inside"])
    }

    func testAFileThatCannotBeRemovedStopsNothing_US25_AC69a() throws {
        let locked = folder.appending(path: "locked"), open = folder.appending(path: "open"), staged = ".\(UUID().uuidString).json"
        for each in [locked, open] {
            try FileManager.default.createDirectory(at: each, withIntermediateDirectories: false)
            try put([staged], in: each)
        }
        let path = locked.path(percentEncoded: false)
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: path) }
        for each in [locked, folder.appending(path: "missing"), open] { RecordStore.sweepStaged(in: each) }
        XCTAssertEqual(try names(in: locked), [staged])
        XCTAssertEqual(try names(in: open), [])
    }

    func testALaunchSweepsTheRecordsFolder_US25_AC69a() async throws {
        DemoRecord.isOn = true
        let demo = try DemoRecord.recordFolder()
        defer {
            DemoRecord.isOn = false
            try? FileManager.default.removeItem(at: demo)
            UserDefaults.standard.removePersistentDomain(forName: DemoRecord.suite)
        }
        let staged = ".\(UUID().uuidString).json"
        try put([staged, ".notes.json"], in: demo)
        _ = try await AppParts.build(reminderTaps: ReminderTaps(), health: NoHealth())
        let left = try names(in: demo)
        XCTAssertFalse(left.contains(staged))
        XCTAssertTrue(left.isSuperset(of: [".notes.json", "health-roadmap.json", "device-id"]))
    }
}
