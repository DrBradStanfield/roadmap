import PDFKit
import UIKit
import XCTest
@testable import HealthRoadmap

/// US-52 AC19: the reader's page, text, photo and folder limits and the kinds a picked file is read
/// as come from the engine's `uploadVerdictsJson` answer, so a folder's walk keeps what a direct pick
/// keeps (a .heic among them). An engine before these fields reads as today's values. Synthetic files only.
final class UploadLimitsFromEngineTests: XCTestCase {
    private typealias File = LabFileReader.UploadFile

    private static let png = UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).pngData { _ in }

    /// A folder's walk keeps every kind a direct pick keeps: a .heic in a folder is read, as it is when picked alone.
    func testAFolderKeepsWhatADirectPickKeeps_US52_AC19() async throws {
        let folder = try Self.folder("Kinds")
        defer { try? FileManager.default.removeItem(at: folder) }
        for name in ["a.heic", "b.png"] { try Self.png.write(to: folder.appending(path: name)) }
        try Data("notes".utf8).write(to: folder.appending(path: "notes.txt"))

        let alone = await LabSourceTests.rules([File(name: "a.heic", bytes: Self.png.count)], [])
        XCTAssertEqual(alone.file("a.heic", Self.png.count), .keep, "a direct pick keeps a .heic")
        let picked = try await LabFileReader.picked(folder, ask: LabSourceTests.rules)
        XCTAssertEqual(picked.map(\.name), ["\(folder.lastPathComponent)/a.heic", "\(folder.lastPathComponent)/b.png"])
    }

    /// An engine with other limits is read by them: pages per PDF, characters per text page, a
    /// picture's long side, files per folder, and the kinds a folder's walk keeps.
    func testTheReaderReadsItsLimitsFromTheEngine_US52_AC19() async throws {
        let limits = #""pdfPages":2,"textPageChars":300,"photoPx":100,"filesPerPick":3"#
        let types = #"{"pdf":"application/pdf","png":"image/png"}"#
        let ask: LabFileReader.AskRules = { files, members in
            LabFileReader.Rules(answer: Self.answer(files: files, members: members, limits: limits, fileTypes: types), files: files, members: members)
        }
        let rules = await ask([], [])
        XCTAssertEqual(rules.limits, LabFileReader.Limits(pdfPages: 2, textPageChars: 300, photoPx: 100, filesPerPick: 3,
                                                          fileTypes: ["pdf": "application/pdf", "png": "image/png"]))

        let pdf = Self.textPDF(pages: 3)
        let read = try LabFileReader.document(from: pdf, name: "r.pdf", rules: await ask([File(name: "r.pdf", bytes: pdf.count)], []))
        XCTAssertEqual(read.pages.count, 2, "the engine's pages per PDF")
        XCTAssertTrue(read.truncated)
        XCTAssertTrue(read.pages.allSatisfy { $0.content.utf16.count <= 300 }, "the engine's characters per page")

        let big = UIGraphicsImageRenderer(size: CGSize(width: 400, height: 300)).pngData { _ in }
        let picture = try LabFileReader.document(from: big, name: "p.png", rules: await ask([File(name: "p.png", bytes: big.count)], []))
        let page = try XCTUnwrap(UIImage(data: try XCTUnwrap(Data(base64Encoded: try XCTUnwrap(picture.pages.first).content))))
        XCTAssertEqual(max(page.size.width, page.size.height), 100, "the engine's long side")

        let folder = try Self.folder("Limits")
        defer { try? FileManager.default.removeItem(at: folder) }
        for name in ["a.pdf", "b.png", "c.jpg", "d.png", "e.png"] { try Self.png.write(to: folder.appending(path: name)) }
        let picked = try await LabFileReader.picked(folder, ask: ask)
        XCTAssertEqual(picked.map { $0.name.split(separator: "/").last.map(String.init) }, ["a.pdf", "b.png", "d.png"],
                       "the engine's kinds, then its files per folder")

        let scan = try await LabFileReader.picked(scan: Array(repeating: try XCTUnwrap(UIImage(data: Self.png)), count: 3), ask: ask)
        XCTAssertEqual(scan.pages?.pages.count, 2, "a scan keeps the engine's pages per PDF")
        XCTAssertEqual(PDFDocument(data: scan.data)?.pageCount, 3, "and one placeholder page")
    }

    /// An engine before these fields reads as today's values, which today's engine sends.
    func testAnEngineBeforeTheseFieldsReadsTodaysValues_US52_AC19() throws {
        let today = LabFileReader.Limits.today
        XCTAssertEqual(today, LabFileReader.Limits(pdfPages: 20, textPageChars: 100_000, photoPx: 2000, filesPerPick: 200,
                                                   fileTypes: ["pdf": "application/pdf", "jpg": "image/jpeg", "jpeg": "image/jpeg",
                                                               "png": "image/png", "heic": "image/heic"]))
        let older = LabFileReader.Rules(answer: Self.answer(files: [], members: [], limits: nil, fileTypes: nil), files: [], members: [])
        XCTAssertEqual(older.limits, today)
        let engine = try HealthEngine()
        XCTAssertEqual(engine.blocking { $0.uploadRules(files: [], members: []) }.limits, today, "today's engine sends today's values")
    }

    // MARK: Helpers

    /// A door answer keeping every file and member asked, with today's caps and `limits`/`fileTypes` added when given.
    private static func answer(files: [File], members: [String], limits: String?, fileTypes: String?) -> String {
        let caps = #""fileBytes":\#(LabFileReader.maxFileBytes),"zipMembers":\#(LabFileReader.maxFolderFiles),"folderBytes":\#(LabFileReader.maxFolderBytes)"#
        let keep = { (n: Int) in "[" + Array(repeating: #""keep""#, count: n).joined(separator: ",") + "]" }
        let types = fileTypes.map { #","fileTypes":\#($0)"# } ?? ""
        return #"{"limits":{\#(caps)\#(limits.map { "," + $0 } ?? "")},"files":\#(keep(files.count)),"zipMembers":\#(keep(members.count))\#(types)}"#
    }

    /// A PDF of `pages` pages, each with a line of text long enough to go as text.
    private static func textPDF(pages: Int) -> Data {
        let line = String(repeating: "Ferritin 80 ug/L reference 30 to 400. ", count: 20)
        return UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 600, height: 800)).pdfData { context in
            for _ in 0..<pages {
                context.beginPage()
                (line as NSString).draw(in: CGRect(x: 20, y: 20, width: 560, height: 760), withAttributes: [.font: UIFont.systemFont(ofSize: 10)])
            }
        }
    }

    private static func folder(_ name: String) throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "\(name) \(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }
}
