// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

struct BloodTestFound: Codable, Equatable, Hashable, Sendable {
    let row: String?
    let name: String
    let units: [String]
}

struct BloodTestSearch: Codable, Equatable, Hashable, Sendable {
    let tests: [BloodTestFound]
    let add: String?
}

struct MedicineSheetAnswer: Codable, Equatable, Hashable, Sendable {
    let key: String
    let status: String
    let drug: String?
    let dose: Double?
}

struct MedicineSheetSave: Codable, Equatable, Hashable, Sendable {
    let kind: String
    let answer: MedicineSheetAnswer?
}

struct SupplementDoseSave: Codable, Equatable, Hashable, Sendable {
    let dose: Double?
}

struct SupplementSearch: Codable, Equatable, Hashable, Sendable {
    let state: String
    let options: [SupplementSearchOption]
    let named: String?
}

struct SupplementSearchOption: Codable, Equatable, Hashable, Sendable {
    let kind: String
    let key: String?
    let name: String
}

extension HealthEngine {

    /// `bloodTestSearchJson`: answers at once; nil from an engine without it.
    func doorBloodTestSearchJson(ask: String) throws -> String? {
        try optionalCall("bloodTestSearchJson", [ask])
    }

    /// `bloodTestSearchJson`'s answer read as BloodTestSearch: a field this build does not know is ignored, an optional one left out is nil.
    static func readBloodTestSearchJson(_ text: String) throws -> BloodTestSearch {
        try JSONDecoder().decode(BloodTestSearch.self, from: Data(text.utf8))
    }

    /// `phoneHoldsJson`: answers at once; nil from an engine without it.
    func doorPhoneHoldsJson(phoneJson: String, shownJson: String, nowIso: String, deviceId: String) throws -> String? {
        try optionalCall("phoneHoldsJson", [phoneJson, shownJson, nowIso, deviceId])
    }

    /// `phoneHoldsJson`'s answer read as Bool: a field this build does not know is ignored, an optional one left out is nil.
    static func readPhoneHoldsJson(_ text: String) throws -> Bool {
        try JSONDecoder().decode(Bool.self, from: Data(text.utf8))
    }
}
