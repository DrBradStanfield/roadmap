import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-83 AC4. Android draws a document's words by these rows, so they must be what this phone draws.
final class DocumentTextTableTests: XCTestCase {
    /// document-text-cases.test.ts checks this hash against the committed table in CI.
    static let tableSHA256 = "4026b19e55a71b75311feef9cd116b37727162e35aad8c2c39ed257ba3fe1991"

    private struct Table: Decodable {
        struct Run: Decodable, Equatable {
            let text: String
            var bold: Bool?
            var italic: Bool?
            var code: Bool?
            var strike: Bool?
        }
        struct Inline: Decodable { let text: String; let runs: [Run] }
        struct Row: Decodable, Equatable { let name: String; let rest: String }
        struct Stacked: Decodable { let rows: [[String]]; let stacked: [Row] }
        let inline: [Inline]
        let stacked: [Stacked]
    }

    func testADocumentsWordsAreHealthCores_US83_AC4() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "document-text-cases", withExtension: "json"), "run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256)
        let table = try JSONDecoder().decode(Table.self, from: data)
        XCTAssertFalse(table.inline.isEmpty || table.stacked.isEmpty)
        for row in table.inline {
            let text = DocumentText.inline(row.text)
            let runs = text.runs.map { run -> Table.Run in
                let style = run.inlinePresentationIntent ?? []
                let on = { (part: InlinePresentationIntent) in style.contains(part) ? true : nil }
                return Table.Run(text: String(text.characters[run.range]), bold: on(.stronglyEmphasized), italic: on(.emphasized), code: on(.code), strike: on(.strikethrough))
            }
            XCTAssertEqual(runs, row.runs, row.text)
        }
        for row in table.stacked {
            XCTAssertEqual(DocumentText.stacked(row.rows).map { Table.Row(name: $0.name, rest: $0.rest) }, row.stacked, "\(row.rows)")
        }
    }
}
