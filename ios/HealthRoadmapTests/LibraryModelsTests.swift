import XCTest
@testable import HealthRoadmap

/// US-77: the library's data as the app reads it from the engine's doors: every page in the library's
/// order, each page whole, an unknown block left out rather than the page, https-only source links, and
/// the About link by a measure's key alone.
final class LibraryModelsTests: XCTestCase {
    func testTheIndexListsTheGroupsInOrderWithEachPagesSummary_US77() throws {
        let engine = try HealthEngine()
        let index = try engine.blocking { try $0.libraryIndex() }
        XCTAssertEqual(index.groups.map(\.title), ["Heart and metabolism", "Everyday", "Screening", "Getting care"])
        let screening = try XCTUnwrap(index.group(LibraryIndex.screening))
        XCTAssertFalse(screening.pages.isEmpty)
        for page in index.groups.flatMap(\.pages) {
            XCTAssertFalse(page.title.isEmpty, page.id)
            XCTAssertFalse(page.summary.isEmpty, page.id)
        }
        XCTAssertEqual(Set(index.groups.flatMap(\.pages).map(\.id)).count, index.groups.flatMap(\.pages).count, "each page once")
    }

    func testEveryPageReadsWholeAndAnUnknownIdIsNone_US77() throws {
        let engine = try HealthEngine()
        let index = try engine.blocking { try $0.libraryIndex() }
        for summary in index.groups.flatMap(\.pages) {
            let page = try XCTUnwrap(try engine.blocking { try $0.libraryPage(id: summary.id) }, summary.id)
            XCTAssertEqual(page.title, summary.title)
            XCTAssertFalse(page.sections.isEmpty, summary.id)
            XCTAssertTrue(page.sections.allSatisfy { !$0.blocks.isEmpty }, "\(summary.id): no block dropped")
        }
        XCTAssertNil(try engine.blocking { try $0.libraryPage(id: "no-such-page") })
    }

    func testABlockOfAnUnknownKindIsLeftOutNotThePage_US77() throws {
        let json = #"{"heading":"H","blocks":[{"kind":"paragraph","text":"A"},{"kind":"table","rows":[]},{"kind":"view","label":"Dr Brad's view","paragraphs":["B"]},{"kind":"steps","items":["one","two"]},{"kind":"note","text":"N"},{"kind":"bullets","items":["x"]}]}"#
        let section = try JSONDecoder().decode(LibraryPage.Section.self, from: Data(json.utf8))
        XCTAssertEqual(section.blocks, [.paragraph("A"), .view(label: "Dr Brad's view", paragraphs: ["B"]), .steps(["one", "two"]), .note("N"), .bullets(["x"])])
    }

    /// US-77, and US-58 AC4's rule (moved here from MyDataLayoutTests with the guide sheet):
    /// only an https source is a link; any other scheme, decoded from the engine's JSON, is text.
    func testOnlyAnHttpsSourceIsALink_US77() throws {
        XCTAssertEqual(LibraryPage.Source(label: "A", url: "https://doi.org/10.1/x").link?.host(), "doi.org")
        XCTAssertNil(LibraryPage.Source(label: "A", url: "http://example.org").link)
        XCTAssertNil(LibraryPage.Source(label: "A", url: "javascript:alert(1)").link)
        let decode = { (url: String) in try JSONDecoder().decode(LibraryPage.Source.self, from: Data(#"{"label":"A","url":"\#(url)"}"#.utf8)) }
        XCTAssertEqual(try decode("https://doi.org/10.1/x").link?.host(), "doi.org")
        XCTAssertNil(try decode("http://example.com").link)
        XCTAssertNil(try decode("javascript:alert(1)").link)
        XCTAssertNil(try decode("tel:123").link)
    }

    /// US-77 AC43: the iPhone links exactly the sources health-core's rule links (`library/source-link.ts`), row by row
    /// from the shared table, and every source the engine serves on every page is a link.
    func testSourceLinksFollowHealthCoresTable_US77_AC43() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "library-source-link-cases", withExtension: "json"))
        let rows = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String: Any]])
        XCTAssertGreaterThan(rows.count, 10)
        for row in rows {
            let address = try XCTUnwrap(row["url"] as? String), link = try XCTUnwrap(row["link"] as? Bool)
            XCTAssertEqual(LibraryPage.Source(label: "A", url: address).link != nil, link, row["name"] as? String ?? address)
        }
        let engine = try HealthEngine()
        let ids = try engine.blocking { try $0.libraryIndex() }.groups.flatMap(\.pages).map(\.id)
        let sources = try ids.flatMap { id in try XCTUnwrap(try engine.blocking { try $0.libraryPage(id: id) }, id).sources }
        XCTAssertGreaterThan(sources.count, 50)
        for source in sources { XCTAssertNotNil(source.link, source.url) }
    }

    func testAnAboutLinkDependsOnTheMeasureAlone_US77() throws {
        let engine = try HealthEngine()
        XCTAssertEqual(try engine.blocking { try $0.aboutPage(for: "ldl") }?.id, "cholesterol-apob")
        XCTAssertEqual(try engine.blocking { try $0.aboutPage(for: "egfr") }?.id, "kidney-function")
        XCTAssertNil(try engine.blocking { try $0.aboutPage(for: "steps") })
    }

    func testTheLoadIsFailedWithoutAnAnswer_US77() {
        XCTAssertEqual(LibraryLoad<Int>(nil), .failed)
        XCTAssertEqual(LibraryLoad<Int>(3), .loaded(3))
    }

    /// US-77 AC42: the Guides list draws the engine's index as it comes, every page once in the library's order,
    /// the three pages no question opens included; no answer is the unavailable screen.
    func testTheGuidesListHoldsEveryPageInTheLibrarysOrder_US77_AC42() throws {
        let engine = try HealthEngine()
        guard case .loaded(let index) = LibraryLoad(try? engine.blocking({ try $0.libraryIndex() })) else {
            return XCTFail("the engine's index loads")
        }
        XCTAssertEqual(index.groups.map { $0.pages.map(\.id) }, [
            ["cholesterol-apob", "lpa", "blood-pressure", "blood-sugar", "kidney-function"],
            ["weight-waist", "protein"],
            ["screening-colorectal", "screening-breast", "screening-cervical", "screening-lung", "screening-prostate",
             "screening-bone-density"],
            ["urgent-care", "questions-for-doctor"],
        ])
        XCTAssertEqual(index.groups.flatMap(\.pages).first { $0.id == "urgent-care" }?.title, "When to seek urgent care")
        XCTAssertEqual(LibraryLoad<LibraryIndex>(nil), .failed)
    }

    /// US-77 AC41: a screening sheet's question opens the page the engine names for that screening; Swift keeps no
    /// table of its own, and with no answer the sheet draws no question row.
    func testAScreeningsQuestionOpensTheEnginesPage_US77_AC41() throws {
        let engine = try HealthEngine()
        let screenings = ["colorectal", "breast", "cervical", "lung", "prostate", "dexa"]
        for screening in screenings {
            let about = try XCTUnwrap(try engine.blocking { try $0.aboutPage(for: screening) }, screening)
            let link = try XCTUnwrap(ScreeningInfo.link(screening, about: about), screening)
            XCTAssertEqual(link.page, about.id, screening)
            XCTAssertEqual(link.question, ScreeningInfo.question(screening), screening)
            XCTAssertNil(ScreeningInfo.link(screening, about: nil), "\(screening): no answer, no row")
        }
        XCTAssertEqual(ScreeningInfo.link("lung", about: LibraryLink(id: "elsewhere", title: "Elsewhere"))?.page, "elsewhere",
                       "the page is the engine's answer, whatever it names")
        XCTAssertNil(ScreeningInfo.link("endometrial", about: LibraryLink(id: "x", title: "X")), "no question, no row")
    }
}
