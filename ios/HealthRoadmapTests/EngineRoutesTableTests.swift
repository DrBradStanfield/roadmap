import CryptoKit
import XCTest
@testable import HealthRoadmap

final class EngineRoutesTableTests: XCTestCase {
    private let checkedCounts = ["routes": 10, "drives": 24]
    static let tableSHA256 = "833bcb7c84af26230e706b1847da096311c29f00d809bb9bb92c758577af44a1"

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
