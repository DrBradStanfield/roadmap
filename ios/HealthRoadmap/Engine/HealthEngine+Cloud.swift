import Foundation
import JavaScriptCore

extension HealthEngine {
    /// Older engines leave out eraseEpoch.
    typealias CloudView = CloudRecordView

    enum CloudNews: Equatable, Sendable {
        case saving, saved, synced, syncedRead
        case failed(SyncProblem)
        /// A record the session took in, carrying the engine's stamp.
        case changed(CloudView)
        /// An unknown event or a record that did not decode.
        case other

        /// `order` is the engine's stamp when the event was sent.
        init(_ event: String, _ payload: String, order: Int) {
            switch event {
            case "saving": self = .saving
            case "saved": self = .saved
            case "synced": self = HealthEngine.readSyncedEvent(payload) == .read ? .syncedRead : .synced
            case "failed": self = .failed(SyncProblem(json: payload))
            case "changed":
                guard var view = try? HealthEngine.readCloudOpen(payload) else { self = .other; return }
                view.order = order
                self = .changed(view)
            default: self = .other
            }
        }
    }

    /// An edit's answer can arrive out of order with a re-read.
    /// Keep the record with the higher stamp.
    func stamp() -> Int { natives.stamp() }

    /// The answer, stamped as it resolves on the engine's queue, before Swift resumes.
    /// News sent after it must be stamped later.
    var stamped: (JSValue) throws -> (String, Int) {
        { [natives] answer in (try HealthEngine.text(answer), natives.stamp()) }
    }

    /// `firstConnect` merges the phone's record up first.
    /// `mergePhone` merges the phone's file regardless of its marker, for edits made during an earlier open.
    /// `sameRecordOnly` refuses a first connect to an account that holds a different record (US-25 AC87).
    func cloudOpen(provider: CloudProvider, deviceId: String, firstConnect: Bool, mergePhone: Bool = false, sameRecordOnly: Bool? = nil) async throws -> CloudView {
        natives.inboxCursors.forget()
        let (json, order) = try await doorCloudOpen(provider: provider.rawValue, deviceId: deviceId, firstConnect: firstConnect, mergePhone: mergePhone,
                                                  sameRecordOnly: sameRecordOnly, read: stamped)
        var view = try Self.readCloudOpen(json)
        view.order = order
        return view
    }

    /// Use the erase and units the screen showed when the edit began.
    /// `choices` holds the per-test units the sheet showed, as JSON.
    func cloudEdit(_ edit: RecordEdit, erase: String, units: String, now: Date, choices: String = "{}", lpaUnit: String) throws -> (outcome: EditOutcome, order: Int) {
        let editJSON = String(decoding: try JSONEncoder().encode(edit), as: UTF8.self)
        let outcome = try doorCloudEdit(editJson: editJSON, erase: erase, shownUnits: units, nowIso: now.formatted(Self.iso), unitsJson: choices, shownLpaUnit: lpaUnit)
        return (outcome, stamp())
    }

    /// Returning to the foreground re-reads and retries a refused save.
    func cloudVisible() throws { _ = try doorCloudVisible() }
    func cloudHidden() throws { _ = try doorCloudHidden() }

    /// True when something changed.
    func cloudRefresh() async throws -> Bool {
        Self.readCloudRefresh(try await doorCloudRefresh()) == .changed
    }

    /// True when waiting edits reached the cloud.
    func cloudFlush() async throws -> Bool {
        Self.readCloudFlush(try await doorCloudFlush()) == .saved
    }

    /// With `copyDown`, merge the cloud record onto the phone before closing.
    /// An unknown answer is `unreachable`. No copy is claimed.
    @discardableResult
    func cloudClose(copyDown: Bool) async throws -> CloudCloseAnswer {
        natives.inboxCursors.forget()
        let answer = Self.readCloudClose(try await doorCloudClose(copyDown: copyDown))
        if case .unknown = answer { return .unreachable }
        return answer
    }

    /// The engine flushes before checking an erase made here.
    /// Nil means an unknown answer or a missing engine method. Disconnect still proceeds.
    func eraseHeld() async throws -> EraseHeldAnswer? {
        guard let text = try await doorCloudEraseHeld() else { return nil }
        let answer = Self.readCloudEraseHeld(text)
        if case .unknown = answer { return nil }
        return answer
    }
}
