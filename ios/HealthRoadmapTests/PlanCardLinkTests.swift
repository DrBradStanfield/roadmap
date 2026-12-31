import SwiftUI
import XCTest
@testable import HealthRoadmap

@MainActor
final class PlanCardLinkTests: XCTestCase {
    private let long = "Author et al. 2024 – A long title that runs over more than one line on a phone (Journal of Long Titles)"

    private func height(_ view: some View, _ size: DynamicTypeSize = .large) -> CGFloat {
        UIHostingController(rootView: view.environment(\.dynamicTypeSize, size)).sizeThatFits(in: CGSize(width: 343, height: 4000)).height
    }

    private func references(_ label: String, _ address: String) throws -> EvidenceDetails {
        EvidenceDetails(reason: nil, guidelines: [], references: [.init(label: label, url: try XCTUnwrap(URL(string: address)))])
    }

    private func suggestion(_ extra: String) throws -> Suggestion {
        try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"a","category":"skin","priority":"info","title":"T","description":"D"\#(extra)}"#.utf8))
    }

    /// Plain words are grey on white, so any colour is the link's.
    private func drawsALink(_ view: some View) throws -> Bool {
        let renderer = ImageRenderer(content: view.frame(width: 343).background(.white).environment(\.colorScheme, .light))
        renderer.scale = 3
        let image = try XCTUnwrap(renderer.cgImage)
        var bytes = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let context = try XCTUnwrap(CGContext(data: &bytes, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4,
                                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        for pixel in stride(from: 0, to: bytes.count, by: 4) {
            let red = Int(bytes[pixel]), green = Int(bytes[pixel + 1]), blue = Int(bytes[pixel + 2])
            if abs(red - blue) > 60 || abs(green - blue) > 60 { return true }
        }
        return false
    }

    func testAReferenceKeepsItsHeightWhateverItsAddress_US73_AC21a() throws {
        for size in [DynamicTypeSize.xSmall, .large, .accessibility5] {
            for label in ["Short", long] {
                let text = height(try references(label, "http://example.org"), size)
                XCTAssertEqual(text, height(try references(label, "https://example.org"), size), "\(size) \(label)")
                XCTAssertGreaterThanOrEqual(text, 44)
            }
        }
    }

    func testOnlyAnHttpsReferenceIsDrawnAsALink_US73_AC21a() throws {
        XCTAssertTrue(try drawsALink(try references(long, "https://example.org")))
        for address in ["http://example.org", "tel:123", "example-app://a"] { XCTAssertFalse(try drawsALink(try references(long, address)), address) }
    }

    func testAProductLinkThatIsNotHttpsLeavesNoGap_US73_AC21a() throws {
        for plain in ["", #","plain":true"#] {
            func row(_ link: String) throws -> CGFloat {
                let card = try suggestion(plain + link)
                return plain.isEmpty ? height(SuggestionDetails(suggestion: card)) : height(SuggestionRow(suggestion: card, dismiss: nil))
            }
            let none = try row("")
            XCTAssertEqual(try row(#","link":"http://example.org""#), none)
            XCTAssertEqual(try row(#","link":"tel:123""#), none)
            XCTAssertGreaterThan(try row(#","link":"https://example.org""#), none + 10)
        }
    }
}
