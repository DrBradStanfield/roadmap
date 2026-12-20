import Foundation
import os

/// The phone's record file and the marker that says the phone holds changes the
/// cloud lacks (US-25 AC11, US-09 AC4): plain files, so the engine reads and writes
/// them on its own queue and never waits on the main thread. The engine reaches them
/// through `EngineNatives` (`phoneRead`, `phoneWrite`, `pending`); their JavaScript
/// side is ios/engine/cloud-adapters.ts `CloudNatives`. `nil` URLs keep them in
/// memory (a quarantined self-test engine, EngineBoot).
final class PhoneFiles: Sendable {
    let record: URL?
    let pending: URL?
    private let sync: SyncFiles?
    private struct Marker: Codable, Equatable {
        var generation = 0
        var erase: Erase?
    }
    private struct Erase: Codable, Equatable {
        let provider: String
        let account: String?
        let state: String
    }

    /// In memory: the record (a quarantined engine has no files), the marker's
    /// generation when there is no marker file, and the highest generation set, so
    /// one set after a clear is still higher than any before it.
    private let memory = OSAllocatedUnfairLock(initialState: (record: String?.none, marker: Marker(), highest: 0))

    init(record: URL?, pending: URL?, sync: SyncFiles? = nil) {
        self.sync = sync
        self.record = record
        self.pending = pending
    }

    /// The record's text, nil when there is none; throws when it is there but unreadable.
    func read() throws -> String? {
        guard let record else { return memory.withLock { $0.record } }
        guard FileManager.default.fileExists(atPath: record.path(percentEncoded: false)) else { return nil }
        return try String(contentsOf: record, encoding: .utf8)
    }

    func write(_ text: String) throws {
        guard let record else { return memory.withLock { $0.record = text } }
        try RecordStore.write(text, to: record)
    }

    func remove() {
        guard let record else { return memory.withLock { $0.record = nil } }
        try? FileManager.default.removeItem(at: record)
    }

    /// The pending marker as a generation (ios/engine/cloud.ts `pending`): "get",
    /// "set" (a higher generation), or "clear-if:<n>" (only while it is still at n).
    /// Answers the generation after; 0 when it is not set. A marker an older app wrote
    /// (empty) reads as generation 1.
    func pending(_ op: String) -> Int {
        marker { marker, highest in
            switch op {
            case "set":
                Self.raise(&marker, &highest)
            case "clear-if:\(marker.generation)":
                marker.generation = 0
            default:
                break
            }
        }.generation
    }

    /// Swift's own set, before a phone edit is written (`drawAndWrite`, US-09 AC4): throws when the
    /// marker file cannot be written, so the edit is refused and nothing is written. The engine's
    /// `pending` native keeps its integer answer.
    func setPending() throws -> Int {
        let (generation, failed) = marker(Self.raise)
        if let failed { throw failed }
        return generation
    }

    /// A set: a generation higher than any this phone has held, so one set after a clear is still higher.
    private static func raise(_ marker: inout Marker, _ highest: inout Int) {
        highest = max(highest, marker.generation) + 1
        marker.generation = highest
    }

    /// A refused phone write puts back the generation it found, `previous` (0: none),
    /// while the marker is still the one it set: a session holding `previous` can
    /// still clear it. Swift's own; never a native the engine can call.
    func restore(_ previous: Int, ifStill generation: Int) {
        marker { marker, _ in
            if marker.generation == generation { marker.generation = previous }
        }
    }

    /// Only the connected account reads its erase. The account stays on the phone.
    func pendingErase(_ write: String? = nil, replacing expected: String? = nil) -> String {
        guard let sync, let provider = sync.read(sync.provider) else { return "" }
        let account = sync.read(sync.account)
        var answer = ""
        marker { marker, _ in
            guard marker.generation > 0 else { return }
            if let saved = marker.erase, saved.provider != provider || saved.account != account { return }
            if let write, expected == (marker.erase?.state ?? "") {
                marker.erase = write.isEmpty ? nil : Erase(provider: provider, account: account, state: write)
            }
            answer = marker.erase?.state ?? ""
        }
        return answer
    }

    private func readMarker(_ url: URL) -> Marker {
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else { return Marker() }
        guard let data = try? Data(contentsOf: url) else { return Marker(generation: 1) }
        if let generation = Int(String(decoding: data, as: UTF8.self)) { return Marker(generation: generation) }
        return (try? JSONDecoder().decode(Marker.self, from: data)) ?? Marker(generation: 1)
    }

    /// An ordinary marker stays a number. An erase travels with it across later edits.
    /// `failed`: the marker file could not be written; only `setPending` reads it.
    @discardableResult
    private func marker(_ change: (inout Marker, inout Int) -> Void) -> (generation: Int, failed: Error?) {
        // Unchecked: `change` runs here, under the lock, and escapes nowhere.
        memory.withLockUnchecked { state in
            var marker = pending.map(readMarker) ?? state.marker
            let found = marker
            change(&marker, &state.highest)
            if marker.generation == 0 { marker.erase = nil } // a cleared marker carries no erase
            guard marker != found else { return (marker.generation, nil) }
            guard let pending else {
                state.marker = marker
                return (marker.generation, nil)
            }
            do {
                if marker.generation == 0 {
                    try FileManager.default.removeItem(at: pending)
                } else if marker.erase == nil {
                    try Data(String(marker.generation).utf8).write(to: pending, options: .atomic)
                } else {
                    try JSONEncoder().encode(marker).write(to: pending, options: .atomic)
                }
                return (marker.generation, nil)
            } catch {
                return (marker.generation, error)
            }
        }
    }
}
