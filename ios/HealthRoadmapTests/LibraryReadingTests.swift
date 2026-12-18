import XCTest
@testable import HealthRoadmap

/// US-77 AC34: the iPhone draws how health-core reads a library page (`libraryReadingJson`). Every page's answer
/// decodes and carries every word of the page; the drawings sit where health-core puts them; and without an answer
/// (no door, a throw, an answer that does not read) the app draws the page's own blocks, plainly, in its order.
/// The grouping rules themselves are health-core's, tested in packages/health-core/src/library/reading.test.ts.
final class LibraryReadingTests: XCTestCase {
    /// The page's blocks a reading's pieces were made from, as the page gives them.
    private func blocks(_ pieces: [LibraryReadingPiece]) -> [LibraryBlock] {
        pieces.flatMap { piece -> [LibraryBlock] in
            switch piece {
            case .prose(let runs): [.paragraph(runs.joined())]
            case .list(let lead, let ordered, let items, _, _):
                (lead.map { [.paragraph($0)] } ?? []) + [ordered ? .steps(items.compactMap(\.whole)) : .bullets(items.compactMap(\.whole))]
            case .paragraph(let text): [.paragraph(text)]
            case .view(let label, let paragraphs): [.view(label: label, paragraphs: paragraphs)]
            case .note(let text): [.note(text)]
            }
        }
    }

    func testCurrentAndOlderReadingAnswers_US77_AC35() throws {
        func list(_ json: String) throws -> ReadingList {
            let piece = try JSONDecoder().decode(LibraryReadingPiece.self, from: Data(json.utf8))
            guard case .list(_, let ordered, let items, let layout, let column) = piece else {
                throw CocoaError(.coderReadCorrupt)
            }
            return ReadingList(items, ordered: ordered, layout: layout, labelColumn: column)
        }
        let old = try list(#"{"kind":"list","ordered":false,"items":[{"label":"A:","text":" B"},{"label":"C:","text":" D"}]}"#)
        XCTAssertEqual(old.layout, .rows)
        XCTAssertTrue(old.labelColumn)
        XCTAssertEqual(old.items.first?.text, "B")
        XCTAssertEqual(old.items.first?.whole, "A: B")
        let current = try list(#"{"kind":"list","ordered":false,"layout":"rows","labelColumn":false,"items":[{"label":"A:","text":" B","whole":"A:  B"}]}"#)
        XCTAssertEqual(current.layout, .rows)
        XCTAssertFalse(current.labelColumn)
        XCTAssertEqual(current.items.first?.text, " B")
        XCTAssertEqual(current.items.first?.whole, "A:  B")
        XCTAssertEqual(LibraryLink(id: "a", title: "A").displayLabel, "About A")
        XCTAssertEqual(LibraryLink(id: "a", title: "A", label: "B").displayLabel, "B")
        XCTAssertTrue(LibraryReading(sections: [], foldSources: nil).folds)
        var card = QuestionCard(id: "a", label: "A", lead: "B", sections: [], sources: [])
        XCTAssertFalse(card.folds)
        card.foldSources = true
        XCTAssertTrue(card.folds)
    }

    func testEveryPageReadsThroughTheEngineWithEveryWord_US77_AC34() throws {
        let engine = try HealthEngine()
        let ids = try engine.blocking { try $0.libraryIndex() }.groups.flatMap(\.pages).map(\.id)
        XCTAssertEqual(ids.count, 15)
        for id in ids {
            let page = try XCTUnwrap(try engine.blocking { try $0.libraryPage(id: id) }, id)
            let reading = try XCTUnwrap(engine.blocking { $0.libraryReading(id: id) }, "\(id): the door answers")
            XCTAssertEqual(Set(reading.sections.map(\.heading)), Set(page.sections.map(\.heading)), id)
            for section in reading.sections {
                let source = try XCTUnwrap(page.sections.first { $0.heading == section.heading })
                XCTAssertEqual(blocks(section.pieces), source.blocks, "\(id) · \(section.heading): every word, in order")
            }
        }
        XCTAssertNil(engine.blocking { $0.libraryReading(id: "no-such-page") })
    }

    func testTheDrawingsAndTheUrgentGroundComeFromTheAnswer_US77_AC34() throws {
        let engine = try HealthEngine()
        let waist = try XCTUnwrap(engine.blocking { $0.libraryReading(id: "weight-waist") })
        XCTAssertEqual(waist.sections.first?.heading, "Measuring your waist")
        XCTAssertEqual(waist.sections.first?.figure, .waistMeasuring)
        XCTAssertEqual(waist.sections.first?.figurePlace, .leads)
        guard case .list(_, true, let steps, .steps, _) = waist.sections.first?.pieces.first else { return XCTFail("the measuring steps") }
        XCTAssertTrue(LibraryFigureKey.waistMeasuring.tiesSteps(steps.count), "each step has its moment in the play")
        XCTAssertEqual(waist.sections.first { $0.heading == "What it is" }?.figure, .waistHeight)
        XCTAssertEqual(try XCTUnwrap(engine.blocking { $0.libraryReading(id: "blood-pressure") }).sections.compactMap(\.figure), [.bloodPressureCuff])
        XCTAssertEqual(try XCTUnwrap(engine.blocking { $0.libraryReading(id: "cholesterol-apob") }).sections.compactMap(\.figure), [.apobParticles])
        let urgent = try XCTUnwrap(engine.blocking { $0.libraryReading(id: "urgent-care") })
        XCTAssertEqual(urgent.sections.filter { $0.urgent == true }.map(\.heading), ["Call your emergency number now"])
    }

    /// No door, a throw (read as no answer), text that does not read, null, or a piece of a kind this build does not
    /// know: no reading, so the app draws the page's plain blocks and no word is lost.
    func testWithoutAReadableAnswerThePageDrawsItsPlainBlocks_US77_AC34() throws {
        XCTAssertNil(LibraryReading.read(nil), "an engine before the door, or a throw")
        XCTAssertNil(LibraryReading.read("not json"))
        XCTAssertNil(LibraryReading.read("null"), "an id the library does not hold")
        XCTAssertNil(LibraryReading.read(#"{"sections":[{"heading":"H","pieces":[{"kind":"table","rows":[]}]}]}"#), "an unknown piece kind")
        XCTAssertNil(LibraryReading.read(#"{"sections":[{"heading":"H"}]}"#), "a section without its pieces")
        let read = try XCTUnwrap(LibraryReading.read(#"{"sections":[{"heading":"H","pieces":[{"kind":"note","text":"N"}],"figure":"later","figurePlace":"beside"}]}"#))
        XCTAssertEqual(read.sections.first?.figure, .unknown("later"), "a drawing this build does not know reads, and draws nothing")
        XCTAssertFalse(LibraryFigureKey.unknown("later").drawn)

        let page = LibraryPage(id: "p", title: "T", summary: "S", group: "G", sections: [
            LibrarySection(heading: "A", blocks: [.paragraph("One."), .bullets(["x: y", "z: w"]), .steps(["1", "2"])]),
            LibrarySection(heading: "B", blocks: [.view(label: "Dr Brad's view", paragraphs: ["V"]), .note("N")]),
        ], sources: [])
        let plain = LibraryReading.plain(page)
        XCTAssertEqual(plain.sections.map(\.heading), ["A", "B"], "the page's own order")
        XCTAssertEqual(plain.sections.map { blocks($0.pieces) }, page.sections.map(\.blocks), "every block, whole")
        XCTAssertTrue(plain.sections.allSatisfy { $0.figure == nil && $0.urgent == nil }, "no drawing, no urgent ground")
        guard case .list(nil, false, let items, _, _) = plain.sections[0].pieces[1] else { return XCTFail("bullets") }
        XCTAssertTrue(items.allSatisfy { $0.label == nil }, "no labels of its own: the rows are health-core's rule")
    }

    func testAScreeningCardShowsTheRecordsViewInPlaceOfTheLibrarys_US77_AC34() throws {
        let reading = LibraryReading(sections: [LibraryReadingSection(heading: "H", pieces: [
            .paragraph(text: "P"), .view(label: "Dr Brad's view", paragraphs: ["Library words."]),
        ], figure: nil, figurePlace: nil, urgent: nil)], foldSources: false)
        let view = try JSONDecoder().decode(ScreeningView.self, from: Data(#"{"screening":"colorectal","label":"Dr Brad's view","paragraphs":["Record words."]}"#.utf8))
        XCTAssertFalse(reading.replacingViews(with: view).folds)
        XCTAssertEqual(reading.replacingViews(with: view).sections[0].pieces,
                       [.paragraph(text: "P"), .view(label: "Dr Brad's view", paragraphs: ["Record words."])])
        XCTAssertEqual(reading.replacingViews(with: nil), reading, "no record view: the library's stays")
    }
}
