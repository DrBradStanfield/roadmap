import XCTest
@testable import HealthRoadmap

final class ChatLinkTests: XCTestCase {
    private func links(_ text: AttributedString) -> [String] { text.runs.compactMap { $0.link?.absoluteString } }

    func testAnAnswersLinksFollowHealthCoresTable_US15_AC112() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "chat-link-cases", withExtension: "json"))
        let rows = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String: Any]])
        XCTAssertGreaterThan(rows.count, 10)
        for row in rows {
            let text = try XCTUnwrap(row["text"] as? String)
            XCTAssertEqual(links(ChatLine(role: .assistant, text: text).shownText), try XCTUnwrap(row["ios"] as? [String]), row["name"] as? String ?? text)
        }
    }

    func testALabUnitKeepsItsStar_US14_AC19() {
        func shown(_ text: String) -> String { String(ChatLine(role: .assistant, text: text).shownText.characters) }
        XCTAssertEqual(shown("White cells 6.1 10*3/uL, platelets 250 10*9/L, *high*, `10*3`"), "White cells 6.1 10*3/uL, platelets 250 10*9/L, high, 10*3")
    }

    func testAnAnswerKeepsItsWordsAndItsBold_US15_AC112() {
        let text = ChatLine(role: .assistant, text: "**Call** [your doctor](tel:123)\nto book.").shownText
        XCTAssertEqual(String(text.characters), "Call your doctor\nto book.")
        XCTAssertEqual(text.runs.first?.inlinePresentationIntent, .stronglyEmphasized)
    }

    func testThePersonsOwnWordsStayAsTyped_US15_AC112() {
        let typed = "Is [this](https://example.org) *2* true? a@example.org"
        let text = ChatLine(role: .user, text: typed).shownText
        XCTAssertEqual(String(text.characters), typed)
        XCTAssertEqual(links(text), [])
    }
}
