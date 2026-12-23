import Foundation
import XCTest
@testable import HealthRoadmap

enum SupplementDoseEngine {
    static let engine: HealthEngine = {
        let url = Bundle.main.url(forResource: "health-engine", withExtension: "js")!
        return try! HealthEngine(source: try! String(contentsOf: url, encoding: .utf8), sourceURL: nil)
    }()

    /// Sending nil means no dose. A refusal sends nothing.
    enum Sent: Equatable {
        case send(Double?)
        case refused(String)
    }

    /// `shown` is the text the box was filled with before typing.
    static func sent(_ typed: String, stored: Double?, shown: String? = nil, in engine: HealthEngine = engine) throws -> Sent {
        let filled = shown ?? stored.map(SupplementSheet.doseText) ?? ""
        do {
            return .send(try engine.blocking { try $0.supplementDose(typed: typed, stored: stored, shown: filled) })
        } catch HealthEngine.EngineError.refused(let words, let reason, _) {
            XCTAssertEqual(reason, .invalidValue, "the dose rule's refusal")
            return .refused(words)
        }
    }
}
