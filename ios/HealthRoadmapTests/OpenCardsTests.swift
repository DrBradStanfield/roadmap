import XCTest
@testable import HealthRoadmap

/// The rules behind openable rows: one List row each, so a tapped heading stays where it is.
@MainActor
final class OpenCardsTests: XCTestCase {
    private func row(_ key: String, inside: [String] = []) -> SupplementListRow {
        SupplementListRow(key: key, name: key, title: key, dose: false,
                          product: SupplementProductCard(product: key, points: [], lines: [], inside: inside.map { SupplementInsideRow(title: $0) }),
                          ticked: false)
    }

    func testAnOpenProductIsARowForEachThingInside_US80_AC30() {
        let rows = [row("powder", inside: ["a", "b", "c"]), row("sleep")]
        let shut = SupplementPiece.pieces(rows, open: [], dosed: { _ in false })
        XCTAssertEqual(shut.map(\.id), ["powder", "sleep"])
        XCTAssertEqual(shut.map(\.last), [true, true], "a line parts each product from the next")

        let open = SupplementPiece.pieces(rows, open: ["powder"], dosed: { $0.key == "powder" })
        XCTAssertEqual(open.map(\.row.key), ["powder", "powder", "powder", "powder", "powder", "sleep"])
        XCTAssertEqual(open.first?.id, "powder", "the row the list scrolls to")
        XCTAssertEqual(Set(open.map(\.id)).count, open.count)
        XCTAssertEqual(open.map(\.last), [false, false, false, false, true, true], "the dose ends the powder")
        XCTAssertEqual(open.dropFirst().prefix(3).compactMap { if case .inside(_, let place) = $0.part { place.hairline } else { nil } },
                       [true, true, false], "a line between the inside rows, none under the last")
        XCTAssertEqual(open[4].part, .dose)
    }

    func testCloseFloatsOnlyWhileTheProductRunsPastBothEnds_US80_AC20() {
        let products = OpenProducts()
        products.bounds = (100, 800)
        let pieces = SupplementPiece.pieces([row("powder", inside: ["a", "b"])], open: ["powder"], dosed: { _ in false })
        products.title("powder", endsAt: 50)
        products.foot(pieces[0], at: 900)
        XCTAssertNil(products.floating, "a shut product never floats a Close")

        products.set("powder", open: true)
        products.title("powder", endsAt: 150)
        products.foot(pieces[0], at: 900)
        XCTAssertNil(products.floating, "its title is on screen")
        products.title("powder", endsAt: 90)
        XCTAssertEqual(products.floating, "powder")
        products.title("powder", endsAt: nil)
        products.foot(pieces[0], at: nil)
        products.foot(pieces[1], at: 850)
        XCTAssertEqual(products.floating, "powder", "List dropped the title, and the rows below still run off the foot")
        products.foot(pieces[1], at: 700)
        XCTAssertNil(products.floating, "its foot is on screen")
        products.foot(pieces[2], at: 950)
        XCTAssertEqual(products.floating, "powder")
        products.set("powder", open: false)
        XCTAssertNil(products.floating)
    }

    func testTwoOpenProductsFloatTheOneOnScreen_US80_AC20() {
        let products = OpenProducts()
        products.bounds = (100, 800)
        let pieces = SupplementPiece.pieces([row("powder", inside: ["a"]), row("capsules", inside: ["b"])], open: ["powder", "capsules"], dosed: { _ in false })
        products.set("powder", open: true)
        products.set("capsules", open: true)
        products.title("powder", endsAt: 20)
        products.foot(pieces[1], at: 300)
        products.title("capsules", endsAt: 340)
        products.foot(pieces[3], at: 1200)
        XCTAssertNil(products.floating)
        products.foot(pieces[1], at: nil)
        products.title("powder", endsAt: nil)
        products.title("capsules", endsAt: 60)
        XCTAssertEqual(products.floating, "capsules")
    }

    func testLinksWithNoReasonAreHeadedSources() {
        XCTAssertEqual(PlanCardWords.evidence(reason: "Because."), "Why this suggestion?")
        XCTAssertEqual(PlanCardWords.evidence(reason: nil), "Sources")
        XCTAssertEqual(PlanCardWords.evidence(reason: ""), "Sources")
    }

    func testASmallChangeIsNotDrawnAsACliff_US73() throws {
        let wide = try XCTUnwrap(MetricChart.roomy([39, 40]))
        XCTAssertLessThanOrEqual(wide[0], 38)
        XCTAssertGreaterThanOrEqual(wide[1], 41)
        XCTAssertNil(MetricChart.roomy([80, 120]), "a real change keeps the chart's own range")
        XCTAssertNil(MetricChart.roomy([5]), "one reading has no slope")
        XCTAssertNil(MetricChart.roomy([]))
    }
}
