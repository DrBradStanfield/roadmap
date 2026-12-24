// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: e29d8b91fff53cb1

import Foundation
import JavaScriptCore

struct InboxAnswer: Codable, Equatable, Hashable, Sendable {
    let view: InboxView?
    let busy: Bool
    let review: InboxReview?
}

struct InboxConsent: Codable, Equatable, Hashable, Sendable {
    let title: String
    let paragraphs: [String]
    let accept: String
    let cancel: String
}

struct InboxLine: Codable, Equatable, Hashable, Sendable {
    let text: String
    let label: String?
    let command: String?
}

struct InboxReview: Codable, Equatable, Hashable, Sendable {
    let state: String
    let decline: String
}

struct InboxSettings: Codable, Equatable, Hashable, Sendable {
    let label: String
    let checked: Bool
}

struct InboxView: Codable, Equatable, Hashable, Sendable {
    let settings: InboxSettings
    let message: String?
    let ask: Bool
    let picker: String?
    let consent: InboxConsent?
    let line: InboxLine?
}

extension HealthEngine {

    /// `inboxStart`: answers at once; nil from an engine without it.
    func doorInboxStart(port: AnyObject) throws -> String? {
        try optionalCall("inboxStart", [port])
    }

    /// `inboxRunJson`: answers a Promise; nil from an engine without it.
    func doorInboxRunJson(request: String) async throws -> String? {
        try await optionalCall("inboxRunJson", [request], read: HealthEngine.text)
    }

    /// `inboxRunJson`, its settled value read by `read` on the engine's queue.
    func doorInboxRunJson<T: Sendable>(request: String, read: @escaping (JSValue) throws -> T) async throws -> T? {
        try await optionalCall("inboxRunJson", [request], read: read)
    }

    /// `inboxRunJson`'s answer read as InboxAnswer: a field this build does not know is ignored, an optional one left out is nil.
    static func readInboxRunJson(_ text: String) throws -> InboxAnswer {
        try JSONDecoder().decode(InboxAnswer.self, from: Data(text.utf8))
    }
}
