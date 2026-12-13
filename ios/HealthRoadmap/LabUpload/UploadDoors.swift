import Foundation

/// The shared upload's doors as the runner reads them (design PR 14, ios/engine/upload-doors.ts):
/// the state stays the engine's text, split from its effects inside JavaScript, so no number in
/// it is ever re-written by Swift. A door's refusal is one typed value, never a throw.
enum UploadDoors {
    /// Why a door would not answer, in its own words: the envelope's refused failure (US-25 AC50).
    struct Refusal: Sendable, Equatable, Error {
        let reason: RefusalReason?
        let message: String
    }

    /// A door's answer: what it gave, or its refusal.
    enum Answer<T: Sendable>: Sendable {
        case answered(T)
        case refused(Refusal)
    }

    /// A door's answer, or its refusal, read from the envelope's kind (US-25 AC50, I-10); nil from an
    /// engine without the door. A failed door still throws: it is ours, never the person's to act on.
    static func answer<T>(_ door: () throws -> T?) throws -> Answer<T>? {
        do {
            return try door().map(Answer.answered)
        } catch HealthEngine.EngineError.refused(let message, let reason, _) {
            return .refused(Refusal(reason: reason, message: message))
        }
    }

    /// Splits `{state, effects}` in the engine, where the state's text is made: `[state, {effects}]`.
    /// The state stays the engine's text, never parsed in Swift (US-25 AC59).
    static let splitScript = "(a) => { const o = JSON.parse(a); return [JSON.stringify(o.state), JSON.stringify({effects: o.effects})]; }"
}

extension HealthEngine {
    /// A new upload's state; nil from an engine without the shared upload's doors.
    func uploadStart(platform: String) throws -> UploadDoors.Answer<String>? {
        try UploadDoors.answer { try doorUploadStartJson(platform: platform) }
    }

    /// One step: the next state's text and its effects; nil from an engine without the door.
    func uploadStep(state: String, event: String, record: String, deviceId: String) throws -> UploadDoors.Answer<UploadStep>? {
        let text: String
        switch try UploadDoors.answer({ try doorUploadStepJson(stateJson: state, eventJson: event, recordJson: record, deviceId: deviceId) }) {
        case .answered(let answered)?: text = answered
        case .refused(let refusal)?: return .refused(refusal)
        case nil: return nil
        }
        guard let parts = try evaluate(UploadDoors.splitScript).call(withArguments: [text])?.toArray() as? [String],
              parts.count == 2 else { throw EngineError.callFailed("the upload step") }
        return .answered(UploadStep(state: parts[0], effects: try Self.readUploadStepJson(parts[1]).effects))
    }

    /// The drawable view's text, or its refusal; nil from an engine without the door.
    func uploadView(state: String, record: String, now: Date, cloudConnected: Bool, deviceId: String) throws -> UploadDoors.Answer<String>? {
        try UploadDoors.answer { try doorUploadViewJson(stateJson: state, recordJson: record, nowIso: now.formatted(HealthEngine.iso),
                                                        cloudConnected: cloudConnected, deviceId: deviceId) }
    }
}

/// One step's answer: the next state, as the engine's text, and the effects to carry out.
struct UploadStep: Sendable {
    let state: String
    let effects: [UploadEffect]
}
