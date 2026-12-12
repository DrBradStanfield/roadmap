import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC59: uploadViewJson's answer, read by the generated reader (`HealthEngine.readUploadViewJson`,
/// from the door's declared type) in place of a hand-written decoder. The answers are the engine's own,
/// captured in every phase from synthetic files (ios/engine/__fixtures__/upload-view-answers.json, made by
/// upload-view-answers.test.ts and copied here by ios/scripts/build-engine.mjs). A newer engine's extra
/// field is ignored, an older engine's missing optional field reads as nil, and a section kind this build
/// does not list reads as unknown.
final class UploadViewAnswersTests: XCTestCase {
    private typealias Object = [String: Any]
    /// SHA-256 of the table file's bytes; upload-view-answers.test.ts checks the same pin in CI.
    static let tableSHA256 = "c8f11407dce34aba4a5138e42f172128d557eb0e281bd053b8b194c802d55ed5"
    private let phases = ["choosing", "consent", "open", "saving", "saveFailed", "done", "failed"]

    private func answers() throws -> [String: Object] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "upload-view-answers", withExtension: "json"),
                                "the table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), Self.tableSHA256, "the table changed: update tableSHA256")
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Object)
        return try XCTUnwrap(table["answers"] as? [String: Object])
    }

    private func text(_ object: Object) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]), as: UTF8.self)
    }

    private func read(_ object: Object) throws -> UploadView { try HealthEngine.readUploadViewJson(try text(object)) }

    func testEveryPhaseReads() throws {
        let answers = try answers()
        XCTAssertEqual(answers.keys.sorted(), phases.sorted())
        for phase in phases {
            let view = try read(try XCTUnwrap(answers[phase]))
            XCTAssertEqual(view.phase, phase)
            XCTAssertFalse(view.summary.isEmpty, phase)
            XCTAssertNotNil(view.engineError, phase)
            XCTAssertEqual(UploadView.decoded(try text(try XCTUnwrap(answers[phase]))), view, phase)
        }
        let open = try read(try XCTUnwrap(answers["open"]))
        // The web-only section is read as unknown, and draws nothing; every other kind is listed.
        XCTAssertEqual(open.identifiedSections.map(\.id), ["undated:undated", "other:undatedPrevious:1", "unsure", "failed", "notSaved"])
        XCTAssertEqual(open.sections[1], .unknown("undatedPrevious"))
        guard case .undated(let fileId, _, _, _, let choose, let chosen) = open.sections[0] else { return XCTFail("\(open.sections)") }
        XCTAssertEqual(fileId, "undated")
        XCTAssertNotNil(choose)
        XCTAssertNil(chosen, "no day is assumed")
        guard case .unsure(_, _, let rows) = open.sections[2], let row = rows.first else { return XCTFail("no unsure row") }
        XCTAssertEqual(row.id, "\(row.fileId):\(row.ref)")
        XCTAssertNotNil(row.value)
        XCTAssertNotNil(open.progress)
        XCTAssertNotNil(open.stop)
        XCTAssertNotNil(open.sure)
        XCTAssertNotNil(open.documents?.kinds)
        XCTAssertEqual(open.editable, true)
        XCTAssertFalse(try XCTUnwrap(open.reviewed).isEmpty)
        XCTAssertNotNil(try read(try XCTUnwrap(answers["saveFailed"])).save.error)
        XCTAssertNotNil(try read(try XCTUnwrap(answers["done"])).done)
        XCTAssertNotNil(try read(try XCTUnwrap(answers["failed"])).refused)
        XCTAssertEqual(try read(try XCTUnwrap(answers["saving"])).closeEnabled, false)
    }

    func testRepeatedUnknownSectionsHaveDistinctIdentities() {
        let section = UploadViewSection.unknown("later")
        XCTAssertNotEqual(section.id(at: 1), section.id(at: 2))
        XCTAssertNotEqual(section.id(at: 1), UploadViewSection.unknown("another").id(at: 1))
    }

    /// A newer engine may add a field anywhere: this build reads the same view.
    func testAFieldThisBuildDoesNotKnowIsIgnored() throws {
        var open = try XCTUnwrap(try answers()["open"])
        let before = try read(open)
        open["later"] = ["any": 1]
        var save = try XCTUnwrap(open["save"] as? Object)
        save["later"] = true
        open["save"] = save
        var sections = try XCTUnwrap(open["sections"] as? [Object])
        for index in sections.indices {
            sections[index]["later"] = "x"
            if var rows = sections[index]["rows"] as? [Object] {
                for row in rows.indices { rows[row]["later"] = 2 }
                sections[index]["rows"] = rows
            }
        }
        open["sections"] = sections
        XCTAssertEqual(try read(open), before)
    }

    /// An older engine may leave out any optional field: it reads as nil, and the page still draws.
    func testAnOlderEngineLeavingOutOptionalFieldsReadsAsNil() throws {
        var open = try XCTUnwrap(try answers()["open"])
        for key in ["progress", "sure", "documents", "stop", "done", "alreadySaved", "phase", "refused", "closeEnabled", "doneLabel",
                    "engineError", "editable", "reviewed"] { open.removeValue(forKey: key) }
        var save = try XCTUnwrap(open["save"] as? Object)
        save.removeValue(forKey: "why")
        save.removeValue(forKey: "error")
        open["save"] = save
        var sections = try XCTUnwrap(open["sections"] as? [Object])
        for index in sections.indices {
            for key in ["choose", "chosen", "retry"] { sections[index].removeValue(forKey: key) }
            if var rows = sections[index]["rows"] as? [Object], sections[index]["kind"] as? String == "unsure" {
                for row in rows.indices {
                    for key in ["value", "unit", "question", "unitNote", "day", "dayLine", "held", "conflict", "error", "replace", "replaceLabel",
                                "replaces", "replacing", "copy"] { rows[row].removeValue(forKey: key) }
                }
                sections[index]["rows"] = rows
            }
        }
        open["sections"] = sections
        let view = try read(open)
        XCTAssertNil(view.progress)
        XCTAssertNil(view.phase)
        XCTAssertNil(view.reviewed)
        XCTAssertNil(view.editable)
        XCTAssertNil(view.save.why)
        guard case .undated(_, _, _, _, let choose, let chosen) = view.sections[0] else { return XCTFail("\(view.sections)") }
        XCTAssertNil(choose)
        XCTAssertNil(chosen)
        guard case .unsure(_, _, let rows) = view.sections[2], let row = rows.first else { return XCTFail("no unsure row") }
        XCTAssertNil(row.value)
        XCTAssertNil(row.replacing)
        XCTAssertNil(row.copy)
    }

    /// A required field missing does not read: the page draws the doors' own words instead, as before.
    func testAViewMissingARequiredFieldDrawsTheDoorsWords() throws {
        var open = try XCTUnwrap(try answers()["open"])
        let words = try XCTUnwrap(open["engineError"] as? String)
        open.removeValue(forKey: "summary")
        XCTAssertThrowsError(try read(open))
        XCTAssertNil(UploadView.decoded(try text(open)))
        XCTAssertEqual(UploadView.words(try text(open)), words)
    }
}
