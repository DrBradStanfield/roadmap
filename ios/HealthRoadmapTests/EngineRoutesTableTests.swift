import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC57 (with AC18): the engine's fence (`EngineHTTP.routes`) equals the calls the phone's cloud adapter
/// sends, as packages/health-core/src/__fixtures__/engine-routes-cases.json holds them (made by
/// ios/engine/engine-routes-cases.test.ts by running `PhoneCloudAdapter` against an in-memory Dropbox and Google
/// Drive; copied here by ios/scripts/build-engine.mjs). Each table route is one fence route, by provider, method,
/// host, path and query names, and each fence route is one table route. The counts and the table's hash are pinned,
/// so a changed table never passes unread; engine-routes-cases.test.ts checks the same hash in CI.
final class EngineRoutesTableTests: XCTestCase {
    /// Rows of each section this check was made against; a table with more or fewer fails.
    private let checkedCounts = ["routes": 7, "drives": 23]
    /// SHA-256 of the table file's bytes this check was made against. After a regenerated table,
    /// check EngineHTTP.routes against it, then update this pin.
    static let tableSHA256 = "887a2a3c81162178a4a49d0a7ab92e1b3779902ba9222f8004bf9a4782504330"

    private func table() throws -> [String: Any] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "engine-routes-cases", withExtension: "json"),
                                "the route table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check EngineHTTP.routes, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func routes() throws -> [EngineHTTP.Route] {
        let table = try table()
        for (section, count) in checkedCounts {
            XCTAssertEqual((table[section] as? [Any])?.count, count, "\(section): the table's row count changed")
        }
        let rows = try XCTUnwrap(table["routes"] as? [[String: Any]])
        return try rows.map { row in
            EngineHTTP.Route(provider: try XCTUnwrap(row["provider"] as? String), method: try XCTUnwrap(row["method"] as? String),
                             host: try XCTUnwrap(row["host"] as? String), path: try XCTUnwrap(row["path"] as? [String]),
                             query: Set(try XCTUnwrap(row["query"] as? [String])))
        }
    }

    func testEveryCallTheAdapterSendsIsAllowed() throws {
        for route in try routes() {
            XCTAssertTrue(EngineHTTP.routes.contains(route), "the adapter sends a call the fence refuses: \(route)")
        }
    }

    func testTheFenceAllowsNothingTheAdapterDoesNotSend() throws {
        let table = try routes()
        for route in EngineHTTP.routes {
            XCTAssertTrue(table.contains(route), "the fence allows a call the adapter never sends: \(route)")
        }
        XCTAssertEqual(EngineHTTP.routes.count, table.count, "a route is listed twice on one side")
    }
}
