import Foundation
import os

/// The pending marker means the phone holds changes the cloud lacks.
/// `nil` URLs keep the quarantined engine's files in memory.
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

    /// Keep the highest generation in memory so a set after a clear is still higher.
    private let memory = OSAllocatedUnfairLock(initialState: (record: String?.none, marker: Marker(), highest: 0))

    init(record: URL?, pending: URL?, sync: SyncFiles? = nil) {
        self.sync = sync
        self.record = record
        self.pending = pending
    }

    /// The connected account's id.
    var account: String? { sync.flatMap { $0.read($0.account) } }

    /// `nil` means no record. An unreadable record throws.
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

    /// Generation 0 means no pending changes. An empty marker reads as generation 1.
    /// `clear-if:<n>` clears only while the generation is still n.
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

    /// Set the marker before writing a phone edit. Refuse the edit if the marker cannot be written.
    func setPending() throws -> Int {
        let (generation, failed) = marker(Self.raise)
        if let failed { throw failed }
        return generation
    }

    private static func raise(_ marker: inout Marker, _ highest: inout Int) {
        highest = max(highest, marker.generation) + 1
        marker.generation = highest
    }

    /// After a refused write, restore `previous` if still `generation` so a session holding `previous` can still clear it.
    /// Swift only; never expose this as an engine native.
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

    /// An erase travels with the marker across later edits.
    /// Only `setPending` checks for a failed marker write.
    @discardableResult
    private func marker(_ change: (inout Marker, inout Int) -> Void) -> (generation: Int, failed: Error?) {
        // `change` runs under the lock and escapes nowhere.
        memory.withLockUnchecked { state in
            var marker = pending.map(readMarker) ?? state.marker
            let found = marker
            change(&marker, &state.highest)
            if marker.generation == 0 { marker.erase = nil }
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
