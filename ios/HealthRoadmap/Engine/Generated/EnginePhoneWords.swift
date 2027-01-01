// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

struct PhoneWords: Codable, Equatable, Hashable, Sendable {
    let entry: PhoneWordsEntry?
    let bloodTest: PhoneWordsBloodTest?
    let welcome: PhoneWordsWelcome?
    let tour: PhoneWordsTour?
    let questions: PhoneWordsQuestions?
    let history: PhoneWordsHistory?
    let screening: PhoneWordsScreening?
    let medicine: PhoneWordsMedicine?
    let supplement: PhoneWordsSupplement?
    let guides: PhoneWordsGuides?
    let chat: PhoneWordsChat?
}

struct PhoneWordsBloodTest: Codable, Equatable, Hashable, Sendable {
    let addTitle: String?
    let search: String?
    let addName: String?
}

struct PhoneWordsChat: Codable, Equatable, Hashable, Sendable {
    let chat: String?
    let history: String?
    let menu: String?
    let newChat: String?
    let ask: String?
    let send: String?
    let stop: String?
    let thinking: String?
    let answering: String?
    let sources: String?
    let retry: String?
    let latest: String?
    let empty: String?
    let done: String?
    let close: String?
}

struct PhoneWordsEntry: Codable, Equatable, Hashable, Sendable {
    let save: String?
    let cancel: String?
    let day: String?
    let unit: String?
    let printedUnit: String?
    let now: String?
    let correct: String?
}

struct PhoneWordsGuides: Codable, Equatable, Hashable, Sendable {
    let step: String?
    let showStep: String?
    let paused: String?
}

struct PhoneWordsHistory: Codable, Equatable, Hashable, Sendable {
    let previous: String?
    let today: String?
    let yesterday: String?
    let latest: String?
    let none: String?
    let empty: String?
    let all: String?
    let allTitle: String?
    let changes: String?
}

struct PhoneWordsMedicine: Codable, Equatable, Hashable, Sendable {
    let status: String?
    let medicine: String?
    let dose: String?
    let other: String?
    let notSure: String?
    let record: String?
    let change: String?
}

struct PhoneWordsQuestions: Codable, Equatable, Hashable, Sendable {
    let back: String?
    let progress: String?
    let month: String?
    let year: String?
    let units: String?
}

struct PhoneWordsScreening: Codable, Equatable, Hashable, Sendable {
    let add: String?
    let addTest: String?
    let edit: String?
    let editTest: String?
    let past: String?
    let latest: String?
    let next: String?
    let when: String?
    let done: String?
}

struct PhoneWordsSupplement: Codable, Equatable, Hashable, Sendable {
    let dose: String?
    let addTitle: String?
    let search: String?
    let addName: String?
    let featured: String?
}

struct PhoneWordsTour: Codable, Equatable, Hashable, Sendable {
    let snapshot: String?
    let foundation: String?
    let bloodTests: String?
    let next: String?
    let done: String?
    let skip: String?
    let spoken: String?
}

struct PhoneWordsWelcome: Codable, Equatable, Hashable, Sendable {
    let start: String?
    let numbers: String?
    let record: String?
    let recorded: String?
}

extension HealthEngine {

    /// `phoneWordsJson`: answers at once; nil from an engine without it.
    func doorPhoneWordsJson() throws -> String? {
        try optionalCall("phoneWordsJson", [])
    }

    /// `phoneWordsJson`'s answer read as PhoneWords: a field this build does not know is ignored, an optional one left out is nil.
    static func readPhoneWordsJson(_ text: String) throws -> PhoneWords {
        try JSONDecoder().decode(PhoneWords.self, from: Data(text.utf8))
    }
}
