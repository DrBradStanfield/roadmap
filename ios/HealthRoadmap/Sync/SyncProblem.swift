import Foundation

/// Why the record is not synced, as the engine classed it (ios/engine/cloud-adapters.ts,
/// its private `failureKind`), and the plain words the Sync screen says for it.
struct SyncProblem: Equatable {
    enum Kind: String, CaseIterable {
        /// The provider refused the sign-in: only signing in again fixes it.
        case signIn = "sign-in"
        /// A newer app wrote the record: this one must update before it syncs.
        case tooNew = "too-new"
        /// No network, or the provider did not answer: it retries by itself.
        case unreachable
        /// The cloud has no room left: Drive's storageQuotaExceeded, or a full Dropbox (US-09 AC38).
        case storageFull = "storage-full"
        /// Edits kept landing while the app opened the cloud record; it tries again later.
        case busy
    }

    let kind: Kind
    private(set) var eraseEpoch: Int?
    private(set) var phase: String?

    /// The 'failed' news's JSON: `{"kind": "...", "detail": "..."}`, with `eraseEpoch` and `phase`
    /// when the engine sends them. Each optional field reads alone: a wrong type drops that field, never the kind.
    init(json: String) {
        let report = try? JSONDecoder().decode(Report.self, from: Data(json.utf8))
        kind = report?.kind.flatMap(Kind.init(rawValue:)) ?? .unreachable
        eraseEpoch = report?.eraseEpoch
        phase = report?.phase
    }

    private struct Report: Decodable {
        let kind: String?, eraseEpoch: Int?, phase: String?
        private enum Keys: String, CodingKey { case kind, eraseEpoch, phase }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            kind = try? c.decode(String.self, forKey: .kind)
            eraseEpoch = try? c.decode(Int.self, forKey: .eraseEpoch)
            phase = try? c.decode(String.self, forKey: .phase)
        }
    }

    /// An engine call that failed: a cloud door's cloud failure by its reason (US-25 AC52);
    /// a reason this build does not know, and anything else, counts as unreachable.
    init(_ error: Error) {
        guard case HealthEngine.EngineError.cloud(let reason) = error else { self.init(kind: .unreachable); return }
        self.init(kind: Kind(reason))
    }

    init(kind: Kind) {
        self.kind = kind
    }

    /// What the Sync screen says. Every case tells the user their edits are safe,
    /// because they are: the phone keeps them until the cloud takes them (US-09 AC4).
    func words(_ provider: CloudProvider) -> String {
        switch kind {
        case .signIn: "\(provider.label) needs you to sign in again. Your changes are on this iPhone until then."
        case .tooNew: "A newer version of this app wrote this record. Update the app to sync. Your changes are on this iPhone."
        case .unreachable: "\(provider.label) could not be reached. Your changes are on this iPhone, and go up when it answers."
        case .storageFull: "Your \(provider.label) is full, so changes cannot go up. Free some space there. Your changes are on this iPhone."
        case .busy: "Changes kept arriving while the app opened your \(provider.label) record. They are on this iPhone, and go up when you come back to the app."
        }
    }
}

private extension SyncProblem.Kind {
    /// A cloud reason's kind, decided for each reason the contract lists (a new one fails to compile).
    init(_ reason: CloudReason) {
        switch reason {
        case .signIn: self = .signIn
        case .tooNew: self = .tooNew
        case .storageFull: self = .storageFull
        case .unreachable, .notOpen, .noOriginal, .unknown: self = .unreachable
        }
    }
}
