import UIKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class UploadDecisionPinsTests: XCTestCase {
    // Synthetic names and bytes only.
    private typealias Row = [String: Any]

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "upload-decisions", withExtension: "json"),
                                "the upload table is missing; run ios/scripts/build-engine.mjs")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? Row)
    }

    private func rows(_ section: String) throws -> [Row] {
        try XCTUnwrap((try table()[section] as? Row)?["rows"] as? [Row], section)
    }

    // A name is a string or a list of strings and {repeat, times} pieces.
    private func text(_ spec: Any?) -> String {
        let pieces = spec as? [Any] ?? [spec as Any]
        return pieces.map { piece in
            if let piece = piece as? String { return piece }
            let repeated = piece as? Row ?? [:]
            return String(repeating: repeated["repeat"] as? String ?? "", count: repeated["times"] as? Int ?? 0)
        }.joined()
    }

    private let now = try! Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    private let png = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).pngData { _ in }
    private let pdf = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 200, height: 200)).pdfData { $0.beginPage() }

    func testAPickedPhotoIsSentAtItsLongSide() throws {
        let px = try XCTUnwrap((try table()["photoResize"] as? Row)?["phone"] as? Int)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let big = UIGraphicsImageRenderer(size: CGSize(width: 3000, height: 1000), format: format).image { _ in }
        let page = try XCTUnwrap(LabFileReader.jpegPage(big))
        let sent = try XCTUnwrap(UIImage(data: XCTUnwrap(Data(base64Encoded: page.content))))
        XCTAssertEqual(sent.size.width * sent.scale, CGFloat(px))
    }

    // The stored sourceFileName is the document deduplication key.
    func testEachFilesSourceFileName() async throws {
        let engine = try HealthEngine()
        for row in try rows("naming") {
            let file: [String: String] = row["kind"] as? String == "zip"
                ? ["zip": try XCTUnwrap(row["zip"] as? String), "path": text(row["path"])]
                : ["name": text(row["name"])]
            let named = try await engine.sourceFileNames([file])
            XCTAssertEqual(named, [text(row["phone"])], "\(file)")
        }
    }
}

extension HealthEngine {
    func sourceFileNames(_ files: [[String: String]]) throws -> [String] {
        let answer = try doorFileNamesJson(filesJson: String(decoding: try JSONEncoder().encode(files), as: UTF8.self))
        return try JSONDecoder().decode([String].self, from: Data(answer.utf8))
    }
}
