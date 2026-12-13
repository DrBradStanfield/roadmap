import CryptoKit
import Foundation

/// The record's file on the phone (US-25 AC4, D5): where it lives, how it is written,
/// and the engine steps that read and write it. RecordStore decides when; this file
/// says how. The web twin is widget-src/src/storage/local-storage-adapter.ts.
extension RecordStore {
    /// The record's file in the app's folder.
    nonisolated static func file(in folder: URL) -> URL {
        folder.appending(path: "health-roadmap.json")
    }

    /// The folder the app keeps the record in, made on first use and marked for iOS
    /// to leave out of iCloud and computer backups (Brad 2026-10-21). The mark is on
    /// the folder, not the file: every save replaces the file, and a mark on it would
    /// go with the old copy. US-56's kept readings use it for their own folder.
    nonisolated static func appFolder(in base: URL = .applicationSupportDirectory, named name: String = "Record") throws -> URL {
        var folder = base.appending(path: name, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        return folder
    }

    /// This install's id, for the record's `meta.lastDeviceId`. Kept in the record's folder,
    /// which backups leave out, so a phone restored from a backup gets a new id and never
    /// writes a shared cloud record as the old phone (D5).
    nonisolated static func deviceId(in folder: URL) throws -> String {
        let file = folder.appending(path: "device-id")
        if let id = try? String(contentsOf: file, encoding: .utf8), id.hasPrefix("ios-") { return id }
        let id = "ios-" + UUID().uuidString.lowercased()
        try write(id, to: file)
        return id
    }

    /// Atomic, so a crash leaves the old record or the new one, never half of each.
    /// Encrypted by data protection until the phone is first unlocked after a restart:
    /// the strictest class (locked whenever the phone is) would fail when iOS
    /// pre-launches the app before the user unlocks, and lock them out of their record.
    nonisolated static func write(_ json: String, to file: URL) throws {
        try Data(json.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// The first record: written whole beside the file, then moved into place. The move
    /// fails if a file is already there, so a first record never replaces one, and a
    /// crash leaves no half-written record that would lock the app out of saving.
    nonisolated static func create(_ json: String, at file: URL) throws {
        let staged = file.deletingLastPathComponent().appending(path: ".\(UUID().uuidString).json")
        try write(json, to: staged)
        do {
            try FileManager.default.moveItem(at: staged, to: file)
        } catch {
            try? FileManager.default.removeItem(at: staged)
            throw error
        }
    }
}

/// What the phone's file holds, as RecordStore shows it.
struct PhoneLoad: Sendable {
    let record: String
    /// My health's rows and the plan; nil when it cannot be read.
    let drawn: HealthEngine.Drawn?
    /// Why it cannot be read; the app then writes nothing.
    let problem: RecordProblem?
}

/// Why the phone's record is not shown (#923; the web's twin is US-65 AC7). Only a record the
/// app refuses "could not be opened": not text, not JSON, not a record, or a newer app's. Any
/// other failure "did not load": the record may be fine, and opening the app again may help.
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
            // A fault inside the app, not the record: opening it again may not mend it (PR 1051 review R3).
            words = "Your saved record did not load, so nothing will be saved over it. \(reason) Close the app and open it again; if this keeps happening, contact us."
        } else {
            words = "Your saved record did not load, so nothing will be saved over it. \(reason) Close the app and open it again to try again."
        }
    }

    /// A refusal: the engine's own (`Refusal`), its failure reading a record that is not JSON or not a
    /// record (reason invalid-record, US-25 AC49), or a file that is not UTF-8 text.
    static func refuses(_ error: Error) -> Bool {
        switch error {
        case HealthEngine.EngineError.refused: true
        case HealthEngine.EngineError.callFailed(_, .invalidRecord): true
        case let error as CocoaError: error.code == .fileReadInapplicableStringEncoding || error.code == .fileReadCorruptFile
        default: false
        }
    }
}

/// A phone file the app cannot interpret, found by an erase (US-25 AC68): its bytes' digest, so
/// the confirmed removal goes only while the file holds exactly what the person was asked about.
struct LocalRemoval: Equatable, Sendable {
    let digest: Data
}

/// What one edit to the phone's file did; a refusal is thrown (`ApplyResult(refusal:)`).
enum PhoneApply: Sendable {
    /// The edit changed nothing, so nothing was written. `healthRecords`: what a Health Records
    /// batch did all the same, results skipped for a bad date included (US-72 AC18).
    case unchanged(healthRecords: HealthRecordCounts?)
    /// `healthRecords`: what a Health Records batch did (US-72).
    case saved(record: String, drawn: HealthEngine.Drawn, healthRecords: HealthRecordCounts?)
}

/// RecordStore's engine work and disk writes, on the engine's queue.
extension HealthEngine {
    /// Reads the phone's file, or starts a first record when there is none.
    func loadPhone(_ file: URL, deviceId: String, units: String) throws -> PhoneLoad {
        let record: String
        // The plain path: `path()` percent-encodes, and "Application Support" has a space.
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
            // US-66 AC14: a record in the old shape is written once, moved, as it opens. No pending
            // marker: the move changes no value, and an open cloud moves its own copy. A refused
            // write leaves the file as it was, and the next open tries again.
            if let moved = drawn.movedRecord, (try? RecordStore.write(moved, to: file)) != nil {
                return PhoneLoad(record: moved, drawn: drawn, problem: nil)
            }
            return PhoneLoad(record: record, drawn: drawn, problem: nil)
        } catch {
            // A damaged file, or one a newer app wrote: keep it as it is for a later fix.
            return PhoneLoad(record: record, drawn: nil, problem: RecordProblem(error))
        }
    }

    /// My health's rows and the plan for `record`, drawn first, then the record written: one that cannot be
    /// drawn is never written. `marking`: set the pending marker before the write, in
    /// this same step, so an app killed between the two never leaves an unmarked edit;
    /// a refused write puts back the generation it found (none, or the earlier one an
    /// opening session holds and can still clear).
    func drawAndWrite(_ record: String, units: String, to file: URL, marking: PhoneFiles?, deviceId: String) throws -> Drawn {
        let shown = try screen(recordJSON: record, now: .now, deviceId: deviceId, units: units)
        let before = marking?.pending("get") ?? 0
        let generation = marking?.pending("set") ?? 0
        do {
            try RecordStore.write(record, to: file)
        } catch {
            marking?.restore(before, ifStill: generation)
            throw error
        }
        return shown
    }

    /// The phone's file read for "Delete all my data" (US-25 AC16), in the erase's step: a record it
    /// reads is erased. A file it cannot interpret (not text, not JSON, not a record: invalid-record),
    /// with no cloud connected, is found and goes only once the person confirmed removing these same
    /// bytes (US-25 AC68, H122): a fresh record replaces it, and the chat history is erased as any erase
    /// erases it. Anything else throws `.unreadable` and changes nothing: a storage failure, a newer
    /// app's record (its own refusal), a cloud connected, or bytes changed since the confirmation.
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

    /// The file's bytes, when the engine reads them as invalid-record or they are not text; nil
    /// when they read, cannot be read from storage, or fail any other way (a newer app's record).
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

    /// One edit to the phone's file: the engine's write rules, checked against the units and Lp(a) unit
    /// `seen` showed (US-25 AC17e, US-05 AC2), My health's rows and the plan in `shownIn` (the per-test
    /// units in force after it), then the atomic write. The store has already checked the pin and the hold.
    func applyOnPhone(_ edit: RecordEdit, to record: String, seen: RecordStore.Screen, current: RecordStore.Screen, shownIn: String, file: URL, marking: PhoneFiles?, deviceId: String) throws -> PhoneApply {
        let outcome: EditOutcome
        if let text = try doorPhoneEdit(recordJson: record, editJson: String(decoding: try JSONEncoder().encode(edit), as: UTF8.self),
                                        shownEpoch: seen.epoch ?? 0, shownUnits: seen.units, shownLpaUnit: seen.lpaUnit,
                                        nowIso: Date.now.formatted(Self.iso), deviceId: deviceId, unitsJson: seen.choices) {
            outcome = try Self.readPhoneEdit(text)
        } else {
            try checkUnits(edit, record: record, seen: seen, current: current, deviceId: deviceId)
            outcome = try apply(edit, to: record, now: .now, deviceId: deviceId, units: seen.choices)
        }
        guard let next = outcome.record else { throw EngineError.callFailed("the edit answered no record") }
        if next == record { return .unchanged(healthRecords: outcome.healthRecords) }
        return .saved(record: next, drawn: try drawAndWrite(next, units: shownIn, to: file, marking: marking, deviceId: deviceId), healthRecords: outcome.healthRecords)
    }

    /// An engine without `phoneEdit` (an over-the-air engine older than the app): the app makes the
    /// door's units and Lp(a) unit checks itself, in the same words. Goes when every engine has the door.
    private func checkUnits(_ edit: RecordEdit, record: String, seen: RecordStore.Screen, current: RecordStore.Screen, deviceId: String) throws {
        // A number read in units the record no longer has: the master switch landed while the sheet was open.
        if RecordStore.dependsOnUnits(edit), seen.units != current.units {
            throw EngineError.refused("Your units changed while this was open, so this was not saved. Close this and enter the value again.")
        }
        // Lp(a)'s unit is the record's: a number typed in another is never saved in this one.
        guard seen.lpaUnit != current.lpaUnit else { return }
        switch edit {
        case .add(let metric, _, _) where metric == "lpa": break
        case .correct(let id, _):
            let lpa = try? history(recordJSON: record, metric: "lpa", now: .now, deviceId: deviceId, units: current.choices)
            guard lpa?.rows.contains(where: { $0.id == id }) == true else { return }
        default: return
        }
        throw EngineError.refused("Your Lp(a) unit changed while this was open, so this was not saved. Close this and enter the value again.")
    }
}

extension RecordStore.ApplyResult {
    /// An edit that threw: the engine's refusal, its words and the row holding the day (US-25 AC49),
    /// or any other failure in its plain words.
    init(refusal error: Error) {
        if case HealthEngine.EngineError.refused(let words, _, let existingId) = error {
            self = .refused(message: words, existingId: existingId)
        } else {
            self = .refused(message: error.localizedDescription, existingId: nil)
        }
    }
}
