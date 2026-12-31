import XCTest
@testable import HealthRoadmap

@MainActor
final class LaunchSweepTests: XCTestCase {
    private let files = FileManager.default
    private var tmp: URL!

    override func setUp() async throws {
        tmp = files.temporaryDirectory.appending(path: "Launch Sweep \(UUID().uuidString)", directoryHint: .isDirectory)
        try files.createDirectory(at: tmp, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? files.removeItem(at: tmp) }

    @discardableResult
    private func put(_ names: [String], in folder: String, of base: URL? = nil) throws -> URL {
        let url = (base ?? tmp).appending(path: folder, directoryHint: .isDirectory)
        try files.createDirectory(at: url, withIntermediateDirectories: true)
        for name in names { try Data("x".utf8).write(to: url.appending(path: name)) }
        return url
    }

    private func left() throws -> Set<String> { Set(try files.subpathsOfDirectory(atPath: tmp.path(percentEncoded: false))) }

    func testEachOfOurFilesGoesWithItsFolder_US25_AC69b() throws {
        for (n, name) in LaunchSweep.names.sorted().enumerated() { try put([name], in: "NSIRD_HealthRoadmap_\(n)") }
        try put([".\(UUID().uuidString).json"], in: "NSIRD_HealthRoadmap_staged")
        LaunchSweep.run(in: tmp)
        XCTAssertEqual(try left(), [])
    }

    func testEverythingElseStays_US25_AC69b() throws {
        try put(["health-roadmap.json"], in: "Other_folder")
        try put(["health-roadmap.json"], in: "nsird_a")
        try put(["health-roadmap.json"], in: "originals/NSIRD_inside")
        try put(["notes.json", "health-roadmap.json.bak", "Health-Roadmap.json", ".notes.json"], in: "NSIRD_other")
        try put([], in: "NSIRD_empty")
        try put(["inside"], in: "NSIRD_folder/health-roadmap.json")
        try Data("x".utf8).write(to: tmp.appending(path: "NSIRD_file"))
        try Data("x".utf8).write(to: tmp.appending(path: "health-roadmap.json"))
        try files.createSymbolicLink(at: tmp.appending(path: "NSIRD_link"), withDestinationURL: tmp.appending(path: "Other_folder"))
        let holdsALink = try put([], in: "NSIRD_holdsALink")
        try files.createSymbolicLink(at: holdsALink.appending(path: "device-id"), withDestinationURL: tmp.appending(path: "NSIRD_file"))
        let before = try left()
        LaunchSweep.run(in: tmp)
        XCTAssertEqual(try left(), before)
    }

    func testAnotherFileBesideOursStaysWithItsFolder_US25_AC69b() throws {
        try put(["health-roadmap.json", "notes.json"], in: "NSIRD_shared")
        LaunchSweep.run(in: tmp)
        XCTAssertEqual(try left(), ["NSIRD_shared", "NSIRD_shared/notes.json"])
    }

    func testAFileThatCannotBeRemovedStopsNothing_US25_AC69b() throws {
        let locked = try put(["device-id"], in: "NSIRD_locked").path(percentEncoded: false)
        for n in 0..<4 { try put(["device-id"], in: "NSIRD_\(n)") }
        try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: locked)
        defer { try? files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: locked) }
        LaunchSweep.run(in: tmp.appending(path: "missing"))
        LaunchSweep.run(in: tmp)
        XCTAssertEqual(try left(), ["NSIRD_locked", "NSIRD_locked/device-id"])
    }

    func testTheSweepKnowsEverySyncFile_US25_AC69b() {
        let all = Mirror(reflecting: SyncFiles(folder: tmp)).children.compactMap { ($0.value as? URL ?? ($0.value as? InboxFile)?.url)?.lastPathComponent }
        XCTAssertGreaterThan(all.count, 7)
        XCTAssertEqual(all.filter { !LaunchSweep.names.contains($0) }, [])
    }

    /// The record's folder cannot be made, so this launch ends before anything is saved.
    func testALaunchSweepsBeforeItsFirstSave_US25_AC69b() async throws {
        DemoRecord.isOn = true
        let demo = URL.applicationSupportDirectory.appending(path: "Demo"), id = UUID().uuidString
        defer {
            DemoRecord.isOn = false
            try? files.removeItem(at: demo)
            UserDefaults.standard.removePersistentDomain(forName: DemoRecord.suite)
        }
        try? files.removeItem(at: demo)
        try files.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: demo)
        let ours = try put(["last-readings.json"], in: "NSIRD_\(id)", of: files.temporaryDirectory)
        do {
            _ = try await AppParts.build(reminderTaps: ReminderTaps(), health: NoHealth())
            XCTFail("the record's folder was made")
        } catch {}
        XCTAssertFalse(files.fileExists(atPath: ours.path(percentEncoded: false)))
    }
}
