import CryptoKit
import Foundation

extension RecordStore {
    nonisolated static func file(in folder: URL) -> URL {
        folder.appending(path: "health-roadmap.json")
    }

    // Exclude the folder from iCloud and computer backups. Each save replaces the file and would lose its mark.
    nonisolated static func appFolder(in base: URL = .applicationSupportDirectory, named name: String = "Record") throws -> URL {
        var folder = base.appending(path: name, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        return folder
    }

    nonisolated static let deviceIdName = "device-id"

    /// Kept in the backup-excluded folder so a restored phone gets a new id
    /// and never writes a shared cloud record as the old phone.
    nonisolated static func deviceId(in folder: URL) throws -> String {
        let file = folder.appending(path: deviceIdName)
        if let id = try? String(contentsOf: file, encoding: .utf8), id.hasPrefix("ios-") { return id }
        let id = "ios-" + UUID().uuidString.lowercased()
        try write(id, to: file)
        return id
    }

    // Atomic writes prevent partial records. Data stays protected until first unlock after restart.
    // Complete protection would block access when iOS pre-launches the app while locked.
    nonisolated static func write(_ json: String, to file: URL) throws {
        try Data(json.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Stages and moves so moveItem fails if a record already exists,
    /// preventing overwrite or a half-written first record.
    nonisolated static func create(_ json: String, at file: URL) throws {
        let staged = file.deletingLastPathComponent().appending(path: stagedName(UUID()))
        try write(json, to: staged)
        do {
            try FileManager.default.moveItem(at: staged, to: file)
        } catch {
            try? FileManager.default.removeItem(at: staged)
            throw error
        }
    }

    nonisolated private static func stagedName(_ id: UUID) -> String { ".\(id.uuidString).json" }

    nonisolated static func isStagedName(_ name: String) -> Bool {
        UUID(uuidString: String(name.dropFirst().dropLast(5))).map(stagedName) == name
    }

    /// Removes what a stopped `create` left behind. Call only before the launch writes here:
    /// iOS runs one process of the app, so no staged file is in use then.
    nonisolated static func sweepStaged(in folder: URL) {
        let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isRegularFileKey])
        for file in files ?? [] {
            guard isStagedName(file.lastPathComponent),
                  (try? file.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { continue }
            try? FileManager.default.removeItem(at: file)
        }
    }
}

struct PhoneLoad: Sendable {
    let record: String
    let drawn: HealthEngine.Drawn?
    // Write nothing while the record cannot be read.
    let problem: RecordProblem?
}

struct RecordProblem: Equatable, Sendable {
    let refused: Bool
    let words: String

    var heading: String { refused ? "Your record could not be opened" : "Your record did not load" }

    init(_ error: Error) {
        refused = Self.refuses(error)
        let reason = error.localizedDescription
        if refused {
            words = "Your saved record could not be opened, so nothing will be saved over it. \(reason)"
        } else if case HealthEngine.EngineError.callFailed = error {
            words = "Your saved record did not load, so nothing will be saved over it. \(reason) Close the app and open it again; if this keeps happening, contact us."
        } else {
            words = "Your saved record did not load, so nothing will be saved over it. \(reason) Close the app and open it again to try again."
        }
    }

    static func refuses(_ error: Error) -> Bool {
        switch error {
        case HealthEngine.EngineError.refused: true
        case HealthEngine.EngineError.callFailed(_, .invalidRecord): true
        case let error as CocoaError: error.code == .fileReadInapplicableStringEncoding || error.code == .fileReadCorruptFile
        default: false
        }
    }
}

/// SHA-256 digest of an unreadable local file so erase only deletes the exact bytes confirmed.
struct LocalRemoval: Equatable, Sendable {
    let digest: Data
}

enum PhoneApply: Sendable {
    // A batch can still report Health Records skipped for a bad date.
    case unchanged(healthRecords: HealthRecordCounts?)
    case saved(record: String, drawn: HealthEngine.Drawn, healthRecords: HealthRecordCounts?)
}

extension HealthEngine {
    func loadPhone(_ file: URL, deviceId: String, units: String) throws -> PhoneLoad {
        let record: String
        // path(percentEncoded: false) because "Application Support" has a space.
        if FileManager.default.fileExists(atPath: file.path(percentEncoded: false)) {
            do {
                record = try String(contentsOf: file, encoding: .utf8)
            } catch {
                return PhoneLoad(record: "", drawn: nil, problem: RecordProblem(error))
            }
        } else {
            record = try newRecord(now: .now, deviceId: deviceId)
            try RecordStore.create(record, at: file)
        }
        do {
            let drawn = try screen(recordJSON: record, now: .now, deviceId: deviceId, units: units)
            // Migration changes no values. The cloud migrates its own copy, so no pending marker is needed.
            // If the write fails, leave the file as it was and retry on the next open.
            if let moved = drawn.movedRecord, (try? RecordStore.write(moved, to: file)) != nil {
                return PhoneLoad(record: moved, drawn: drawn, problem: nil)
            }
            return PhoneLoad(record: record, drawn: drawn, problem: nil)
        } catch {
            // Keep damaged or newer-app files untouched so nothing overwrites them.
            return PhoneLoad(record: record, drawn: nil, problem: RecordProblem(error))
        }
    }

    // Never write a record that cannot be drawn. When marking, set the marker first or refuse the edit.
    // A crash must never leave an unmarked edit. Restore the prior generation if the write fails.
    func drawAndWrite(_ record: String, units: String, to file: URL, marking: PhoneFiles?, deviceId: String) throws -> Drawn {
        let shown = try screen(recordJSON: record, now: .now, deviceId: deviceId, units: units)
        let before = marking?.pending("get") ?? 0
        let generation = try marking?.setPending() ?? 0
        do {
            try RecordStore.write(record, to: file)
        } catch {
            marking?.restore(before, ifStill: generation)
            throw error
        }
        return shown
    }

    // Only replace an invalid local file with no cloud connected and the exact bytes confirmed.
    // This also erases chat history. Change nothing on storage failure or a newer app's record.
    func readForErase(_ file: URL, historyJSON: String?, deviceId: String, readable: Bool, phoneOnly: Bool, confirmed: LocalRemoval?) throws -> PhoneEraseAnswer {
        if readable, confirmed == nil {
            guard let record = try? ChatHistoryStore.stored(file) else { throw RecordStore.PhoneErase.unreadable }
            return try eraseOnPhone(recordJSON: record, historyJSON: historyJSON, now: .now, deviceId: deviceId)
        }
        guard phoneOnly, let found = uninterpretable(file, deviceId: deviceId) else { throw RecordStore.PhoneErase.unreadable }
        guard found == confirmed else { throw confirmed == nil ? RecordStore.PhoneErase.uninterpretable(found) : .unreadable }
        let fresh = try newRecord(now: .now, deviceId: deviceId)
        let chat = try eraseOnPhone(recordJSON: fresh, historyJSON: historyJSON, now: .now, deviceId: deviceId)
        return PhoneEraseAnswer(record: fresh, chatHistory: chat.chatHistory)
    }

    private func uninterpretable(_ file: URL, deviceId: String) -> LocalRemoval? {
        guard let bytes = try? Data(contentsOf: file) else { return nil }
        if let text = String(data: bytes, encoding: .utf8) {
            do {
                _ = try eraseOnPhone(recordJSON: text, historyJSON: nil, now: .now, deviceId: deviceId)
                return nil
            } catch EngineError.callFailed(_, .invalidRecord), EngineError.refused(_, .invalidRecord?, _) {
            } catch {
                return nil
            }
        }
        return LocalRemoval(digest: Data(SHA256.hash(data: bytes)))
    }

    // The caller must check the pin and hold. Use the units seen for validation,
    // including Lp(a), and the units in force after the edit for drawing.
    func applyOnPhone(_ edit: RecordEdit, to record: String, seen: RecordStore.Screen, shownIn: String, file: URL, marking: PhoneFiles?, deviceId: String) throws -> PhoneApply {
        guard let text = try doorPhoneEdit(recordJson: record, editJson: String(decoding: try JSONEncoder().encode(edit), as: UTF8.self),
                                           shownEpoch: seen.epoch ?? 0, shownUnits: seen.units, shownLpaUnit: seen.lpaUnit,
                                           nowIso: Date.now.formatted(Self.iso), deviceId: deviceId, unitsJson: seen.choices)
        else { throw EngineError.callFailed("HealthEngine.phoneEdit is not defined") }
        let outcome = try Self.readPhoneEdit(text)
        guard let next = outcome.record else { throw EngineError.callFailed("the edit answered no record") }
        if next == record { return .unchanged(healthRecords: outcome.healthRecords) }
        return .saved(record: next, drawn: try drawAndWrite(next, units: shownIn, to: file, marking: marking, deviceId: deviceId), healthRecords: outcome.healthRecords)
    }
}

extension RecordStore.ApplyResult {
    init(refusal error: Error) {
        if case HealthEngine.EngineError.refused(let words, _, let existingId) = error {
            self = .refused(message: words, existingId: existingId)
        } else {
            self = .refused(message: error.localizedDescription, existingId: nil)
        }
    }
}
