import Foundation

struct SyncProblem: Equatable {
    enum Kind: String, CaseIterable {
        case signIn = "sign-in"
        case tooNew = "too-new"
        case unreachable
        case storageFull = "storage-full"
        case differentRecord = "different-record"
        case busy
    }

    let kind: Kind
    private(set) var eraseEpoch: Int?
    private(set) var phase: String?
    /// An unreadable Google Drive copy blocks a save whose erase is ahead.
    private(set) var eraseHeldWords: String?
    private var differentRecordWords: String?

    /// A malformed optional field must not hide the failure kind.
    /// Keep the engine's detail out of the sync message.
    init(json: String) {
        let report = HealthEngine.readFailedEvent(json)
        kind = report?.kind.flatMap { Kind(rawValue: $0.rawValue) } ?? .unreachable
        eraseEpoch = report?.eraseEpoch
        phase = report?.phase
        eraseHeldWords = report?.eraseHeldWords
    }

    init(_ error: Error) {
        switch error {
        case HealthEngine.EngineError.cloud(let reason): self.init(kind: Kind(reason))
        case HealthEngine.EngineError.differentRecord(let words, _):
            self.init(kind: .differentRecord)
            differentRecordWords = words
        default: self.init(kind: .unreachable)
        }
    }

    init(kind: Kind) {
        self.kind = kind
    }

    func words(_ provider: CloudProvider) -> String {
        eraseHeldWords ?? kindWords(provider)
    }

    /// The phone must keep edits until the cloud takes them.
    private func kindWords(_ provider: CloudProvider) -> String {
        switch kind {
        case .signIn: "\(provider.label) needs you to sign in again. Your changes are on this iPhone until then."
        case .tooNew: "A newer version of this app wrote this record. Update the app to sync. Your changes are on this iPhone."
        case .differentRecord: differentRecordWords ?? SyncProblem(kind: .unreachable).kindWords(provider)
        case .unreachable: "\(provider.label) could not be reached. Your changes are on this iPhone, and go up when it answers."
        case .storageFull: "Your \(provider.label) is full, so changes cannot go up. Free some space there. Your changes are on this iPhone."
        case .busy: "Changes kept arriving while the app opened your \(provider.label) record. They are on this iPhone, and go up when you come back to the app."
        }
    }
}

private extension SyncProblem.Kind {
    init(_ reason: CloudReason) {
        switch reason {
        case .signIn: self = .signIn
        case .tooNew: self = .tooNew
        case .storageFull: self = .storageFull
        case .differentRecord: self = .differentRecord
        case .unreachable, .notOpen, .noOriginal, .unknown: self = .unreachable
        }
    }
}
