import XCTest
@testable import HealthRoadmap

/// US-09 AC87: a phone edit made while a cloud is connected is written only once its pending marker is
/// on disk. A marker that cannot be written refuses the edit, and the record and the marker stay as
/// they were; a retry that can write both lands, and both survive the files being opened again.
@MainActor
final class PendingMarkerWriteTests: XCTestCase {
    private var folder: URL!
    /// The marker's own folder, made read-only to refuse its write while the record's folder stays writable.
    private var markerFolder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Pending Marker \(UUID().uuidString)")
        markerFolder = FileManager.default.temporaryDirectory.appending(path: "Pending Marker Sync \(UUID().uuidString)")
        for each in [folder!, markerFolder!] { try FileManager.default.createDirectory(at: each, withIntermediateDirectories: true) }
    }

    override func tearDown() async throws {
        try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: markerFolder.path(percentEncoded: false))
        for each in [folder!, markerFolder!] { try? FileManager.default.removeItem(at: each) }
        UnitChoices().save()
    }

    private var marker: URL { markerFolder.appending(path: "sync-pending") }
    private var recordFile: URL { RecordStore.file(in: folder) }

    private func markerWrites(_ allowed: Bool) throws {
        try FileManager.default.setAttributes([.posixPermissions: allowed ? 0o755 : 0o555], ofItemAtPath: markerFolder.path(percentEncoded: false))
    }

    private func files() -> PhoneFiles { PhoneFiles(record: recordFile, pending: marker) }

    private func onDisk(_ url: URL) throws -> String { try String(contentsOf: url, encoding: .utf8) }

    func testAnEditWhoseMarkerCannotBeWrittenIsRefusedAndARetryLands_US09_AC87() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 3, height: 165)))
        // An earlier edit still waits for the cloud: generation 3, which an opening session may hold.
        try Data("3".utf8).write(to: marker)
        let phone = files()
        store.link(RecordStore.Source.Link(account: "dropbox:test", pending: phone))
        let (record, file) = (store.recordJSON, try onDisk(recordFile))

        try markerWrites(false)
        XCTAssertTrue(FileManager.default.isWritableFile(atPath: folder.path(percentEncoded: false)), "the record's own destination is writable")
        let refused = await store.apply(.add(metric: "weight", value: 70, day: "2026-11-13"))
        guard case .refused(_, nil) = refused else { return XCTFail("the edit was saved with no marker: \(refused)") }
        XCTAssertEqual(store.recordJSON, record, "the store shows the record it had")
        XCTAssertEqual(try onDisk(recordFile), file, "the phone's file is not written")
        XCTAssertEqual(try onDisk(marker), "3", "the earlier generation is still on disk")
        XCTAssertEqual(phone.pending("get"), 3)

        try markerWrites(true)
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 70, day: "2026-11-13")))
        XCTAssertNotEqual(store.recordJSON, record)
        let generation = try XCTUnwrap(Int(try onDisk(marker)))
        XCTAssertGreaterThan(generation, 3, "the retry raised the marker past the earlier edit's")

        // Opened again from the files alone: the edit and its marker are both there.
        XCTAssertEqual(files().pending("get"), generation)
        let reopened = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        XCTAssertEqual(reopened.recordJSON, store.recordJSON, "the retried edit is on disk")
        XCTAssertNotEqual(reopened.recordJSON, record)
    }

    /// The same at the write step itself: a refused marker write throws before the record is written.
    func testDrawAndWriteThrowsBeforeTheRecordWhenTheMarkerCannotBeSet_US09_AC87() throws {
        let engine = try HealthEngine()
        let record = try engine.blocking { try $0.newRecord(now: .now, deviceId: "test") }
        try Data("3".utf8).write(to: marker)
        let (phone, destination) = (files(), recordFile)
        try markerWrites(false)
        XCTAssertThrowsError(try engine.blocking { try $0.drawAndWrite(record, units: "{}", to: destination, marking: phone, deviceId: "test") })
        XCTAssertFalse(FileManager.default.fileExists(atPath: recordFile.path(percentEncoded: false)), "no record was written")
        XCTAssertEqual(phone.pending("get"), 3)
        // The engine's own native keeps its integer answer, whatever the disk did.
        XCTAssertGreaterThan(phone.pending("set"), 3)
        XCTAssertEqual(try onDisk(marker), "3")
    }
}
