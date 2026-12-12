import CryptoKit
import XCTest

/// The generators check the same pins in CI. Review changed rows before updating either pin.
enum RuleTable {
    private struct Table<Row: Decodable>: Decodable {
        let cases: [Row]
    }

    static func rows<Row: Decodable>(_ type: Row.Type, in bundle: Bundle, named name: String,
                                     count: Int, sha256: String) throws -> [Row] {
        let data = try Self.data(in: bundle, named: name, sha256: sha256)
        let rows = try JSONDecoder().decode(Table<Row>.self, from: data).cases
        XCTAssertEqual(rows.count, count, name)
        return rows
    }

    static func data(in bundle: Bundle, named name: String, sha256: String) throws -> Data {
        let url = try XCTUnwrap(bundle.url(forResource: name, withExtension: "json"), name)
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), sha256, name)
        return data
    }
}
