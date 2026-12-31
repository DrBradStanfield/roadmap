import Foundation

/// Never parse the engine's state in Swift so no number is rewritten.
/// `fits: true` tells the engine that this app draws the FIT row, and `letters: true` a letter's. An older engine ignores both.
enum UploadDoors {
    struct Refusal: Sendable, Equatable, Error {
        let reason: RefusalReason?
        let message: String
    }

    enum Answer<T: Sendable>: Sendable {
        case answered(T)
        case refused(Refusal)
    }

    /// A missing door returns nil. A refusal is a value. A failed door still throws.
    /// Failures are never the person's to act on.
    static func answer<T>(_ door: () throws -> T?) throws -> Answer<T>? {
        do {
            return try door().map(Answer.answered)
        } catch HealthEngine.EngineError.refused(let message, let reason, _) {
            return .refused(Refusal(reason: reason, message: message))
        }
    }

    static let splitScript = "(a) => { const o = JSON.parse(a); return [JSON.stringify(o.state), JSON.stringify({effects: o.effects})]; }"
}

extension HealthEngine {
    func uploadStart(platform: String) throws -> UploadDoors.Answer<String>? {
        try UploadDoors.answer { try doorUploadStartJson(platform: platform) }
    }

    func uploadStep(state: String, event: String, record: String, deviceId: String) throws -> UploadDoors.Answer<UploadStep>? {
        let text: String
        switch try UploadDoors.answer({ try doorUploadStepJson(stateJson: state, eventJson: event, recordJson: record, deviceId: deviceId, fits: true, letters: true) }) {
        case .answered(let answered)?: text = answered
        case .refused(let refusal)?: return .refused(refusal)
        case nil: return nil
        }
        guard let parts = try evaluate(UploadDoors.splitScript).call(withArguments: [text])?.toArray() as? [String],
              parts.count == 2 else { throw EngineError.callFailed("the upload step") }
        return .answered(UploadStep(state: parts[0], effects: try Self.readUploadStepJson(parts[1]).effects))
    }

    func uploadView(state: String, record: String, now: Date, cloudConnected: Bool, deviceId: String) throws -> UploadDoors.Answer<String>? {
        try UploadDoors.answer { try doorUploadViewJson(stateJson: state, recordJson: record, nowIso: now.formatted(HealthEngine.iso),
                                                        cloudConnected: cloudConnected, deviceId: deviceId, fits: true, letters: true) }
    }
}

struct UploadStep: Sendable {
    let state: String
    let effects: [UploadEffect]
}
