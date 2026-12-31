// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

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
