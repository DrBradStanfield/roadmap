// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 2eb645fc7cb48f64

import Foundation

enum AppleHealthDaysAnswer: Codable, Equatable, Hashable, Sendable {
    case off
    case mine
    case other
    case recordChanged
    case erased(warning: String)
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case kind, warning
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "off":
            self = .off
        case "mine":
            self = .mine
        case "other":
            self = .other
        case "recordChanged":
            self = .recordChanged
        case "erased":
            self = try .erased(warning: json.decode(String.self, forKey: .warning))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .off:
            try json.encode("off", forKey: .kind)
        case .mine:
            try json.encode("mine", forKey: .kind)
        case .other:
            try json.encode("other", forKey: .kind)
        case .recordChanged:
            try json.encode("recordChanged", forKey: .kind)
        case .erased(let warning):
            try json.encode("erased", forKey: .kind)
            try json.encode(warning, forKey: .warning)
        case .unknown(let tag):
            try json.encode(tag, forKey: .kind)
        }
    }
}
