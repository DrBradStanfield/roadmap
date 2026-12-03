import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-14 AC17: the phone's own markdown splitter (`DocumentText.blocks`, the fallback when an older
/// engine sends a document without its blocks) is a copy of health-core's `documentBlocks` with the
/// iPhone's rules. This pins the copy: for every case in the table generated from health-core
/// (packages/health-core/src/__fixtures__/document-blocks-cases.json, made by
/// document-blocks-cases.test.ts and copied here by ios/scripts/build-engine.mjs), the phone splits
/// the case's markdown under its title and must give the same blocks, one per list item. A case
/// count or table hash other than this one fails, so a changed table is never passed unread;
/// document-blocks-cases.test.ts checks the hash against the committed table in CI, which runs no Swift.
final class DocumentBlocksPinTests: XCTestCase {
    /// The cases in the table this test last passed against; a table with more or fewer fails.
    private let portedCases = 37
    /// SHA-256 of the table file's bytes this test last passed against. After a regenerated table,
    /// run this test against it, then update this pin.
    static let tableSHA256 = "01d1bb6e1976c5c11027f9f70f99364c9fca841dbf75031e43285d6bad0d3943"

    /// A table block as the phone's enum; nil for a kind it does not know.
    private func block(_ row: [String: Any]) -> DocumentText.Block? {
        let text = row["text"] as? String ?? ""
        switch row["kind"] as? String {
        case "heading": return .heading(level: row["level"] as? Int ?? 0, text: text)
        case "bullet": return .bullet(text)
        case "numbered": return .numbered(row["marker"] as? String ?? "", text)
        case "table": return .table(row["rows"] as? [[String]] ?? [])
        case "paragraph": return .paragraph(text)
        default: return nil
        }
    }

    func testThePhonesSplitterIsHealthCores_US14_AC17() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "document-blocks-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the copy against each changed case, then update tableSHA256")
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let cases = try XCTUnwrap(table["cases"] as? [[String: Any]])
        XCTAssertEqual(cases.count, portedCases)
        for row in cases {
            let name = row["name"] as? String ?? "?"
            let markdown = try XCTUnwrap(row["md"] as? String, name)
            let expected = try XCTUnwrap(row["blocks"] as? [[String: Any]], name).map(block)
            XCTAssertEqual(DocumentText.blocks(markdown, title: row["title"] as? String), expected.compactMap { $0 }, name)
            XCTAssertFalse(expected.contains(nil), "\(name): a block kind the phone does not know")
        }
    }

    /// The engine sends each document's blocks (myData.documents[].blocks), and the page draws them:
    /// for every case, as one record's documents, they are what the phone's own splitter gives.
    @MainActor
    func testTheEngineSendsTheBlocksThePageDraws_US14_AC17() throws {
        let data = try Data(contentsOf: try XCTUnwrap(Bundle(for: Self.self).url(forResource: "document-blocks-cases", withExtension: "json")))
        let cases = try XCTUnwrap((try JSONSerialization.jsonObject(with: data) as? [String: Any])?["cases"] as? [[String: Any]])
        let engine = try HealthEngine()
        let empty = try engine.blocking { try $0.newRecord(now: .now, deviceId: "test") }
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(empty.utf8)) as? [String: Any])
        record["documents"] = cases.map { row -> [String: Any] in
            ["id": row["name"] ?? "", "title": row["title"] as? String ?? "", "type": "clinic_letter", "date": NSNull(), "fileRef": "",
             "contentHash": "", "mimeType": "", "extractedText": row["md"] ?? "", "addedAt": "2026-10-01T00:00:00.000Z", "metadata": [:], "sourceFileName": NSNull()]
        }
        let json = String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
        let shelf = try XCTUnwrap(try engine.blocking { try $0.screen(recordJSON: json, now: .now, deviceId: "test") }.myData.documents?.value)
        XCTAssertEqual(shelf.others.count, cases.count)
        for document in shelf.others {
            let sent = try XCTUnwrap(document.blocks?.blocks, document.id)
            XCTAssertEqual(sent, DocumentText.blocks(document.content, title: document.title), document.id)
        }
    }

    /// An older engine sends no blocks, and one this app cannot read (a kind it does not know) reads
    /// as none: the document still lists, and the page splits its markdown itself.
    func testMissingOrUnknownBlocksFallBackToThePhonesSplitter_US14_AC17() throws {
        let row = { (blocks: String) in #"{"id":"d","title":"Letter","typeLabel":"Clinic Letter","day":null,"content":"+ a","sourceFileName":null,"original":null"# + blocks + "}" }
        let decode = { (json: String) in try JSONDecoder().decode(MyData.Document.self, from: Data(json.utf8)) }
        XCTAssertNil(try decode(row("")).blocks)
        XCTAssertNil(try decode(row(#","blocks":[{"kind":"paragraph","text":"x"},{"kind":"quote","text":"y"}]"#)).blocks?.blocks)
        XCTAssertNil(try decode(row(#","blocks":"x""#)).blocks?.blocks)
        let sent = try decode(row(#","blocks":[{"kind":"bullets","items":["a","b"]},{"kind":"numbered","items":[{"marker":"2)","text":"c"}]}]"#)).blocks?.blocks
        XCTAssertEqual(sent, [.bullet("a"), .bullet("b"), .numbered("2)", "c")])
    }
}
