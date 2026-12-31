import CryptoKit
import XCTest
@testable import HealthRoadmap

final class ReminderModeTableTests: XCTestCase {
    static let tableSHA256 = "daf4fe7270ae72e21fc564878f4a63d58e03b45c66451a4dbced10c8e58bb4cc"

    private struct Row: Decodable {
        let mode, event, next: Value
        let effect: Value?
    }

    private struct Value: Decodable {
        let kind: String
        let attempt, epoch, askedAt, lastRead: Int?
        let granted: Bool?

        enum Unknown: Error { case kind(String) }

        func mode() throws -> ReminderMode {
            switch kind {
            case "off": return .off
            case "asking": return .asking(attempt: try XCTUnwrap(attempt))
            case "on": return .on(epoch: try XCTUnwrap(epoch))
            case "paused": return .paused(epoch: epoch)
            default: throw Unknown.kind(kind)
            }
        }

        func event() throws -> ReminderEvent {
            switch kind {
            case "incompatible": return .incompatible(epoch: epoch)
            case "compatible": return .compatible
            case "read": return .read(epoch: epoch)
            case "erased": return .erased
            case "tappedOn": return .tappedOn(attempt: try XCTUnwrap(attempt))
            case "tappedOff": return .tappedOff
            case "asked": return .asked(attempt: try XCTUnwrap(attempt), granted: try XCTUnwrap(granted),
                                        epoch: epoch, askedAt: askedAt, lastRead: lastRead)
            default: throw Unknown.kind(kind)
            }
        }

        func effect() throws -> ReminderEffect {
            switch kind {
            case "refresh": return .refresh
            case "askPermission": return .askPermission(attempt: try XCTUnwrap(attempt))
            case "resnapshotAndAsk": return .resnapshotAndAsk(attempt: try XCTUnwrap(attempt))
            default: throw Unknown.kind(kind)
            }
        }
    }

    func testUS83_AC9() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "reminder-mode-cases", withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256)
        let rows = try JSONDecoder().decode([Row].self, from: data)
        XCTAssertEqual(rows.count, 105)
        for (index, row) in rows.enumerated() {
            let (next, effect) = ReminderMode.transition(try row.mode.mode(), try row.event.event())
            XCTAssertEqual(next, try row.next.mode(), "row \(index)")
            XCTAssertEqual(effect, try row.effect?.effect(), "row \(index)")
        }
    }
}
