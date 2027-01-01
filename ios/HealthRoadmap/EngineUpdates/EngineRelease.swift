import CryptoKit
import Foundation

enum EngineRelease {
    /// Trusted keys must match ios/engine/signing-keys.json.
    /// The release script refuses any other key.
    static let publicKeys: [String: String] = [
        "daily": "rVHa1bJ5T6wGMKwNSTz+Vjmw7wkm4mzcJja3krs52kg=",
        "cold": "Rd9GxYU0sK2GmpuCLeHHpkJTlwg5ppmr1o6C11zZhzg=",
        "ci": "IRVIQw6gXNjk4+7TterhMNIzlUE8Pen2a6f70TU1cdc=",
    ]

    static let channel = "production"
    static let maxBundleBytes = 8 * 1024 * 1024
    /// Largest manifest or signature in bytes.
    static let maxSmallBytes = 16 * 1024
    /// Minimum seconds between checks nobody asked for.
    static let checkInterval: TimeInterval = 60 * 60
    /// Releases dated further ahead of the phone's clock than this are refused.
    static let clockSkew: TimeInterval = 2 * 24 * 60 * 60

    static var baseURL: URL {
        #if DEBUG
        if let local = UserDefaults.standard.string(forKey: "EngineUpdateBaseURL"), let url = URL(string: local) { return url }
        #endif
        return URL(string: "https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/ios/engine-release/")!
    }

    static var trustedKeys: [String: Curve25519.Signing.PublicKey] {
        var keys = publicKeys.compactMapValues { text in
            Data(base64Encoded: text).flatMap { try? Curve25519.Signing.PublicKey(rawRepresentation: $0) }
        }
        #if DEBUG
        if let text = UserDefaults.standard.string(forKey: "EngineUpdateTestKey"), let raw = Data(base64Encoded: text),
           let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw) { keys["debug"] = key }
        #endif
        return keys
    }

    static var appId: String { Bundle.main.bundleIdentifier ?? "" }
    static var appBuild: Int { Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0 }
}

struct BundledEngine {
    struct Facts: Decodable, Equatable {
        let bridge: String
        let schemaVersion: Int
        let version: Int
    }

    let source: String
    let url: URL
    let facts: Facts

    init(bundle: Bundle = .main) throws {
        guard let url = bundle.url(forResource: "health-engine", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8),
              let factsURL = bundle.url(forResource: "health-engine", withExtension: "json"),
              let facts = try? JSONDecoder().decode(Facts.self, from: Data(contentsOf: factsURL))
        else { throw HealthEngine.EngineError.missingBundle }
        self.source = source
        self.url = url
        self.facts = facts
    }
}
