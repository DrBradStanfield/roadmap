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
            case .list(let lead, let ordered, let items, let layout, let column):
                (lead.map { [.paragraph($0)] } ?? []) + [{ ordered ? .steps($0) : .bullets($0) }(ReadingList(items, ordered: ordered, layout: layout, labelColumn: column).items.map(\.whole))]
            case .paragraph(let text): [.paragraph(text)]
            case .view(let label, let paragraphs): [.view(label: label, paragraphs: paragraphs)]
            case .note(let text): [.note(text)]
            }
        }
    }

    private func list(_ json: String) throws -> ReadingList {
        let piece = try JSONDecoder().decode(LibraryReadingPiece.self, from: Data(json.utf8))
        guard case .list(_, let ordered, let items, let layout, let column) = piece else { throw CocoaError(.coderReadCorrupt) }
        return ReadingList(items, ordered: ordered, layout: layout, labelColumn: column)
    }

    /// US-77 AC35: with health-core's fields the app draws exactly what they say, whatever its own rule would give.
    func testACurrentAnswerIsDrawnAsSent_US77_AC35() throws {
        let rows = try list(#"{"kind":"list","ordered":false,"layout":"rows","labelColumn":false,"items":[{"label":"A:","text":"B","whole":"A: B"},{"label":"C:","text":"D","whole":"C: D"}]}"#)
        XCTAssertEqual(rows, ReadingList.literal(.rows, column: false, [("A:", "B", "A: B"), ("C:", "D", "C: D")]), "short labels, yet no column: the answer says so")
        let bullets = try list(#"{"kind":"list","ordered":false,"layout":"bullets","items":[{"label":"A:","text":"B","whole":"A: B"},{"label":"C:","text":"D","whole":"C: D"}]}"#)
        XCTAssertEqual(bullets.layout, .bullets, "every item labelled, yet bullets: the answer says so")
        XCTAssertEqual(bullets.items.map(\.whole), ["A: B", "C: D"])
        let steps = try list(#"{"kind":"list","ordered":true,"layout":"steps","items":[{"text":"One","whole":"One"}]}"#)
        XCTAssertEqual(steps, ReadingList.literal(.steps, column: false, [(nil, "One", "One")]))
        XCTAssertEqual(LibraryLink(id: "a", title: "A", label: "Read about A").displayLabel, "Read about A")
        XCTAssertTrue(LibraryReading(sections: [], foldSources: true).folds)
        XCTAssertFalse(LibraryReading(sections: [], foldSources: false).folds)
        var card = QuestionCard(id: "a", label: "A", lead: "B", sections: [], sources: [])
        card.foldSources = true
        XCTAssertTrue(card.folds)
        XCTAssertTrue(ReadingList.literal(.rows, column: true, []).labelColumn(at: .large))
        XCTAssertFalse(ReadingList.literal(.rows, column: true, []).labelColumn(at: .accessibility1), "an accessibility size stacks each label")
    }

    /// US-77 AC35: an engine from before AC35 sends none of the fields, and keeps the space after each label in the
    /// text. The app draws what it drew before: rows when more than one item and all labelled, a label column when no
    /// label is longer than 12 characters, the space dropped in a row, the item whole for VoiceOver, "About <title>",
    /// pages folding their sources and question cards showing them open.
    func testAnOlderAnswerDrawsWhatTheAppDrewBefore_US77_AC35() throws {
        let short = try list(#"{"kind":"list","ordered":false,"items":[{"label":"A:","text":" B"},{"label":"C:","text":" D"}]}"#)
        XCTAssertEqual(short, ReadingList.literal(.rows, column: true, [("A:", "B", "A: B"), ("C:", "D", "C: D")]))
        let long = try list(#"{"kind":"list","ordered":false,"items":[{"label":"Twelve chars:","text":" B"},{"label":"C:","text":" D"}]}"#)
        XCTAssertEqual(long.layout, .rows)
        XCTAssertFalse(long.labelColumn, "a 13-character label: every label stacks")
        let twelve = try list(#"{"kind":"list","ordered":false,"items":[{"label":"Twelve char:","text":" B"},{"label":"C:","text":" D"}]}"#)
        XCTAssertTrue(twelve.labelColumn, "12 characters still share the column")
        XCTAssertFalse(twelve.labelColumn(at: .accessibility3), "an accessibility size stacks each label")
        let one = try list(#"{"kind":"list","ordered":false,"items":[{"label":"A:","text":" B"}]}"#)
        XCTAssertEqual(one, ReadingList.literal(.bullets, column: false, [("A:", "B", "A: B")]), "one item: a bullet, whole")
        let mixed = try list(#"{"kind":"list","ordered":false,"items":[{"label":"A:","text":" B"},{"text":"C"}]}"#)
        XCTAssertEqual(mixed.layout, .bullets)
        XCTAssertEqual(mixed.items.map(\.whole), ["A: B", "C"])
        let steps = try list(#"{"kind":"list","ordered":true,"items":[{"text":" One"},{"text":"Two"}]}"#)
        XCTAssertEqual(steps, ReadingList.literal(.steps, column: false, [(nil, " One", " One"), (nil, "Two", "Two")]), "no label: words untouched")
        XCTAssertEqual(LibraryLink(id: "a", title: "A").displayLabel, "About A")
        XCTAssertTrue(LibraryReading(sections: [], foldSources: nil).folds, "a page folds its sources")
        XCTAssertTrue(LibraryReading.plain(LibraryPage(id: "p", title: "T", summary: "S", group: "G", sections: [], sources: [])).folds)
        XCTAssertFalse(QuestionCard(id: "a", label: "A", lead: "B", sections: [], sources: []).folds, "a question card shows them open")
    }

    /// US-77 AC35: the rule moved to health-core, it did not change. For every page the bundled engine reads, each list
    /// drawn from health-core's fields equals the list this app drew from the same words before AC35.
    func testEveryPageDrawsAsTheAppsOwnRuleDrewIt_US77_AC35() throws {
        let engine = try HealthEngine()
        let ids = try engine.blocking { try $0.libraryIndex() }.groups.flatMap(\.pages).map(\.id)
        XCTAssertEqual(ids.count, 15)
        var lists = 0, rows = 0
        for id in ids {
            let reading = try XCTUnwrap(engine.blocking { $0.libraryReading(id: id) }, id)
            XCTAssertEqual(reading.foldSources, OlderEngine.pageFoldsSources, id)
            for piece in reading.sections.flatMap(\.pieces) {
                guard case .list(_, let ordered, let items, let layout, let column) = piece else { continue }
                XCTAssertNotNil(layout, "\(id): health-core sends the layout")
                XCTAssertTrue(items.allSatisfy { $0.whole != nil }, "\(id): health-core sends each whole")
                // The same item as an engine before AC35 sent it: the label, then the rest of the words unchanged.
                let older = items.map { item in
                    LibraryReadingItem(label: item.label, text: String((item.whole ?? "").dropFirst(item.label?.count ?? 0)), whole: nil)
                }
                let sent = ReadingList(items, ordered: ordered, layout: layout, labelColumn: column)
                XCTAssertEqual(sent, ReadingList(older, ordered: ordered, layout: nil, labelColumn: nil), "\(id): \(items.map { $0.whole ?? "" })")
                lists += 1
                if sent.layout == .rows { rows += 1 }
            }
        }
        XCTAssertGreaterThan(lists, 0)
        XCTAssertGreaterThan(rows, 0, "some page reads as labelled rows, so the column rule is exercised")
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

private extension ReadingList {
    /// A list built from its drawn values, for comparison.
    static func literal(_ layout: LibraryListLayout, column: Bool, _ items: [(String?, String, String)]) -> ReadingList {
        ReadingList(items.map { LibraryReadingItem(label: $0.0, text: $0.1, whole: $0.2) }, ordered: layout == .steps, layout: layout, labelColumn: column)
    }
}
