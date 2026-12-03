import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-35 AC6, US-25 AC43: the phone keys a document as the web and the connector do,
/// 'sha256-<lowercase hex>' of its bytes. The cases are generated from health-core
/// (packages/health-core/src/__fixtures__/document-key-cases.json, made by
/// document-key-cases.test.ts and copied here by ios/scripts/build-engine.mjs); the phone hashes
/// with its own SHA-256 (`LabFileReader.contentHash`). A table hash other than this one fails, so a
/// changed table never passes unread; document-key-cases.test.ts checks the same hash in CI.
final class DocumentKeyTableTests: XCTestCase {
    /// SHA-256 of the table file's bytes this test was checked against.
    static let tableSHA256 = "1063159f0116956a5441cf64a2fbc20a77cbdcd35fde5b8b32711c8c042323d5"

    func testTheDocumentKeyIsHealthCores_US35_AC6() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "document-key-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the cases, then update tableSHA256")
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let cases = try XCTUnwrap(table["cases"] as? [[String: String]])
        XCTAssertFalse(cases.isEmpty)
        for row in cases {
            let bytes = try XCTUnwrap(Data(base64Encoded: try XCTUnwrap(row["base64"])), "a case's bytes")
            XCTAssertEqual(LabFileReader.contentHash(bytes), row["key"], "\(bytes.count) bytes")
        }
    }
}
