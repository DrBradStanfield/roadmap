import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-14 AC9: the phone's "View original file" state (`DocumentOriginal`, a hand port) answers every
/// row of health-core's table (packages/health-core/src/__fixtures__/document-original-cases.json,
/// copied here by ios/scripts/build-engine.mjs), apart from the phone-only rows named below. A table
/// hash other than this one fails, so a changed table never passes unread;
/// document-original-cases.test.ts checks the same hash in CI.
final class DocumentOriginalTableTests: XCTestCase {
    /// SHA-256 of the table file's bytes this port was checked against. After a changed table,
    /// check the port against each changed row, then update this pin.
    static let tableSHA256 = "d78311d4c37e5c77ddc9964d61ca0e3cbbb5c564a93750a24c2cf9adc5131be1"

    private let file = URL(fileURLWithPath: "/tmp/originals/Letter.pdf")
    private let notice = "Could not load the original file from your cloud storage."

    /// Where the phone parts from the web's table: it shows the original on the page, in Quick Look.
    private let phoneOnly = ["opening opened": "showing"]

    private func state(_ name: String) throws -> DocumentOriginal {
        switch name {
        case "idle": .idle
        case "opening": .opening
        case "failed": .failed(notice)
        case "showing": .showing(file)
        default: throw Unknown.name("state \(name)")
        }
    }

    private func event(_ name: String) throws -> DocumentOriginal.Event {
        switch name {
        case "open": .open
        case "opened": .opened(file)
        case "missing": .missing(notice)
        default: throw Unknown.name("event \(name)")
        }
    }

    private enum Unknown: Error { case name(String) }

    func testEveryTableRow_US14_AC9() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "document-original-cases", withExtension: "json"),
                                "the table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the port against each changed row, then update tableSHA256")
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let rows = try XCTUnwrap(table["original"] as? [[String: String]])
        XCTAssertEqual(rows.count, 9, "every state x event of the web's three states and three events")
        var parted: [String] = []
        for row in rows {
            let from = try XCTUnwrap(row["state"]), on = try XCTUnwrap(row["event"])
            let key = "\(from) \(on)"
            if phoneOnly[key] != nil { parted.append(key) }
            let next = try state(phoneOnly[key] ?? XCTUnwrap(row["next"]))
            XCTAssertEqual(DocumentOriginal.transition(try state(from), try event(on)), next, key)
        }
        XCTAssertEqual(parted, Array(phoneOnly.keys), "each phone-only row parts from a row the table holds")
    }

    /// The rows the web's table has no words for: Quick Look's state, and the page going, Quick
    /// Look closing and the alert's dismissal.
    func testThePhoneOnlyRows_US14_AC9() throws {
        let rows: [(DocumentOriginal, DocumentOriginal.Event, DocumentOriginal)] = [
            (.showing(file), .open, .showing(file)),
            (.showing(file), .opened(file), .showing(file)),
            (.showing(file), .missing(notice), .showing(file)),
            (.showing(file), .cancelled, .showing(file)),
            (.showing(file), .closed, .idle),
            (.showing(file), .dismissed, .showing(file)),
            (.idle, .cancelled, .idle),
            (.opening, .cancelled, .idle),
            (.failed(notice), .cancelled, .failed(notice)),
            (.idle, .closed, .idle),
            (.opening, .closed, .opening),
            (.failed(notice), .closed, .failed(notice)),
            (.idle, .dismissed, .idle),
            (.opening, .dismissed, .opening),
            (.failed(notice), .dismissed, .idle),
        ]
        for (from, on, next) in rows {
            XCTAssertEqual(DocumentOriginal.transition(from, on), next, "\(from) + \(on)")
        }
    }

    func testOnlyAReadOrAPreviewKeepsCopies_US14_AC9() {
        XCTAssertEqual([DocumentOriginal.idle, .opening, .failed(notice), .showing(file)].map(\.keepsCopies), [false, true, false, true])
    }
}
