// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

enum CloudStep: Codable, Equatable, Sendable {
    case connection(state: String, provider: String?, attempt: Int, session: Int?, firstConnect: Bool, signInKey: Int, effects: [CloudStepEffect])
    case status(status: String, at: Double? = nil, problem: OpaqueJSON? = nil)
    case leave(state: String, step: String)
    case press(press: String, acknowledging: Bool)
    case outcome(outcome: String?, copied: Bool)

    private enum Key: String, CodingKey {
        case answer, state, provider, attempt, session, firstConnect, signInKey, effects, status, at, problem, step, press, acknowledging, outcome, copied
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .answer) {
        case "connection":
            self = try .connection(state: json.decode(String.self, forKey: .state), provider: json.decodeIfPresent(String.self, forKey: .provider), attempt: json.decode(Int.self, forKey: .attempt), session: json.decodeIfPresent(Int.self, forKey: .session), firstConnect: json.decode(Bool.self, forKey: .firstConnect), signInKey: json.decode(Int.self, forKey: .signInKey), effects: json.decode([CloudStepEffect].self, forKey: .effects))
        case "status":
            self = try .status(status: json.decode(String.self, forKey: .status), at: json.decodeIfPresent(Double.self, forKey: .at), problem: json.decodeIfPresent(OpaqueJSON.self, forKey: .problem))
        case "leave":
            self = try .leave(state: json.decode(String.self, forKey: .state), step: json.decode(String.self, forKey: .step))
        case "press":
            self = try .press(press: json.decode(String.self, forKey: .press), acknowledging: json.decode(Bool.self, forKey: .acknowledging))
        case "outcome":
            self = try .outcome(outcome: json.decodeIfPresent(String.self, forKey: .outcome), copied: json.decode(Bool.self, forKey: .copied))
        case let tag:
            throw DecodingError.dataCorruptedError(forKey: .answer, in: json, debugDescription: "CloudStep: no case \(tag)")
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .connection(let state, let provider, let attempt, let session, let firstConnect, let signInKey, let effects):
            try json.encode("connection", forKey: .answer)
            try json.encode(state, forKey: .state)
            try json.encode(provider, forKey: .provider)
            try json.encode(attempt, forKey: .attempt)
            try json.encode(session, forKey: .session)
            try json.encode(firstConnect, forKey: .firstConnect)
            try json.encode(signInKey, forKey: .signInKey)
            try json.encode(effects, forKey: .effects)
        case .status(let status, let at, let problem):
            try json.encode("status", forKey: .answer)
            try json.encode(status, forKey: .status)
            try json.encodeIfPresent(at, forKey: .at)
            try json.encodeIfPresent(problem, forKey: .problem)
        case .leave(let state, let step):
            try json.encode("leave", forKey: .answer)
            try json.encode(state, forKey: .state)
            try json.encode(step, forKey: .step)
        case .press(let press, let acknowledging):
            try json.encode("press", forKey: .answer)
            try json.encode(press, forKey: .press)
            try json.encode(acknowledging, forKey: .acknowledging)
        case .outcome(let outcome, let copied):
            try json.encode("outcome", forKey: .answer)
            try json.encode(outcome, forKey: .outcome)
            try json.encode(copied, forKey: .copied)
        }
    }
}

enum CloudStepEffect: Codable, Equatable, Sendable {
    case refuse(message: String)
    case cancel
    case keep
    case unkeep
    case showPhone
    case showCloud(view: OpaqueJSON)
    case remember(provider: String)
    case open(attempt: Int, firstConnect: Bool, mergePhone: Bool)
    case closeSession(attempt: Int)

    private enum Key: String, CodingKey {
        case type, message, view, provider, attempt, firstConnect, mergePhone
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .type) {
        case "refuse":
            self = try .refuse(message: json.decode(String.self, forKey: .message))
        case "cancel":
            self = .cancel
        case "keep":
            self = .keep
        case "unkeep":
            self = .unkeep
        case "showPhone":
            self = .showPhone
        case "showCloud":
            self = try .showCloud(view: json.decode(OpaqueJSON.self, forKey: .view))
        case "remember":
            self = try .remember(provider: json.decode(String.self, forKey: .provider))
        case "open":
            self = try .open(attempt: json.decode(Int.self, forKey: .attempt), firstConnect: json.decode(Bool.self, forKey: .firstConnect), mergePhone: json.decode(Bool.self, forKey: .mergePhone))
        case "closeSession":
            self = try .closeSession(attempt: json.decode(Int.self, forKey: .attempt))
        case let tag:
            throw DecodingError.dataCorruptedError(forKey: .type, in: json, debugDescription: "CloudStepEffect: no case \(tag)")
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .refuse(let message):
            try json.encode("refuse", forKey: .type)
            try json.encode(message, forKey: .message)
        case .cancel:
            try json.encode("cancel", forKey: .type)
        case .keep:
            try json.encode("keep", forKey: .type)
        case .unkeep:
            try json.encode("unkeep", forKey: .type)
        case .showPhone:
            try json.encode("showPhone", forKey: .type)
        case .showCloud(let view):
            try json.encode("showCloud", forKey: .type)
            try json.encode(view, forKey: .view)
        case .remember(let provider):
            try json.encode("remember", forKey: .type)
            try json.encode(provider, forKey: .provider)
        case .open(let attempt, let firstConnect, let mergePhone):
            try json.encode("open", forKey: .type)
            try json.encode(attempt, forKey: .attempt)
            try json.encode(firstConnect, forKey: .firstConnect)
            try json.encode(mergePhone, forKey: .mergePhone)
        case .closeSession(let attempt):
            try json.encode("closeSession", forKey: .type)
            try json.encode(attempt, forKey: .attempt)
        }
    }
}

extension HealthEngine {

    /// `cloudStepJson`: answers at once; nil from an engine without it.
    func doorCloudStepJson(ask: String) throws -> String? {
        try optionalCall("cloudStepJson", [ask])
    }

    /// `cloudStepJson`'s answer read as CloudStep: a field this build does not know is ignored, an optional one left out is nil.
    static func readCloudStepJson(_ text: String) throws -> CloudStep {
        try JSONDecoder().decode(CloudStep.self, from: Data(text.utf8))
    }

    /// `placeName`: answers at once; nil from an engine without it.
    func doorPlaceName(name: String) throws -> String? {
        try optionalCall("placeName", [name])
    }
}
