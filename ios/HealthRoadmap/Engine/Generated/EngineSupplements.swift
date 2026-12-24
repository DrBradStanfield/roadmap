// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: e29d8b91fff53cb1

import Foundation

struct SupplementDoseSave: Codable, Equatable, Hashable, Sendable {
    let dose: Double?
}

struct SupplementSearch: Codable, Equatable, Hashable, Sendable {
    let state: String
    let options: [SupplementSearchOption]
}

struct SupplementSearchOption: Codable, Equatable, Hashable, Sendable {
    let kind: String
    let key: String?
    let name: String
}
