import Foundation
import XCTest
@testable import HealthRoadmap

/// The app's bundled engine, asked what the supplement sheet's Save sends, through the call the sheet makes
/// (`HealthEngine.supplementDose`, US-06 AC35). The door must answer: an engine without it fails here.
enum SupplementDoseEngine {
    static let engine: HealthEngine = {
        let url = Bundle.main.url(forResource: "health-engine", withExtension: "js")!
        return try! HealthEngine(source: try! String(contentsOf: url, encoding: .utf8), sourceURL: nil)
    }()

    /// What Save does: sends this dose (nil: no dose), or sends nothing and shows these words.
    enum Sent: Equatable {
        case send(Double?)
        case refused(String)
    }

    /// What Save does with `typed` over `stored`; the box was filled with `shown`, by default as the sheet fills it.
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
