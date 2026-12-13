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

    /// Each engine limit is held to 1 through today's value (a missing one reads as today's), and the
    /// kinds to those this build's reader reads: empty reads as today's, an unknown kind is never collected.
    func testEngineLimitsAreClampedAndKindsHeldToWhatTheAppReads_US52_AC19() async throws {
        let today = LabFileReader.Limits.today
        func limits(_ extra: String?, _ fileTypes: String? = nil) -> LabFileReader.Limits {
            LabFileReader.Rules(answer: Self.answer(files: [], members: [], limits: extra, fileTypes: fileTypes), files: [], members: []).limits
        }
        let cases: [(String, LabFileReader.Limits, [Int])] = [
            ("one field only", limits(#""pdfPages":5"#), [5, today.textPageChars, today.photoPx, today.filesPerPick]),
            ("zero and negative", limits(#""pdfPages":0,"textPageChars":-3,"photoPx":0,"filesPerPick":-1"#), [1, 1, 1, 1]),
            ("oversized", limits(#""pdfPages":21,"textPageChars":100001,"photoPx":99999,"filesPerPick":500"#),
             [today.pdfPages, today.textPageChars, today.photoPx, today.filesPerPick]),
        ]
        for (what, read, expected) in cases {
            XCTAssertEqual([read.pdfPages, read.textPageChars, read.photoPx, read.filesPerPick], expected, what)
            XCTAssertEqual(read.fileTypes, today.fileTypes, what)
        }
        XCTAssertEqual(limits(nil, "{}").fileTypes, today.fileTypes, "an empty fileTypes reads as today's kinds")
        let unknown = #"{"pdf":"application/pdf","webp":"image/webp"}"#
        XCTAssertEqual(limits(nil, unknown).fileTypes, ["pdf": "application/pdf"], "a kind this build cannot read is dropped")

        // A tiny text page reads without a crash: the page keeps its label and is marked cut.
        let tiny = LabFileReader.Rules(file: { _, _ in .keep }, member: { _ in .keep }, maxMemberBytes: 1 << 20, maxMembers: 1, maxTotalBytes: 1 << 20,
                                       limits: limits(#""textPageChars":1"#))
        let read = try LabFileReader.document(from: Self.textPDF(pages: 1), name: "r.pdf", rules: tiny)
        XCTAssertEqual(read.pages.map(\.content), ["[Page 1/1]\n"])
        XCTAssertTrue(read.truncated)

        let folder = try Self.folder("Unknown kind")
        defer { try? FileManager.default.removeItem(at: folder) }
        for name in ["a.pdf", "b.webp"] { try Self.png.write(to: folder.appending(path: name)) }
        let picked = try await LabFileReader.picked(folder) { files, members in
            LabFileReader.Rules(answer: Self.answer(files: files, members: members, limits: nil, fileTypes: unknown), files: files, members: members)
        }
        XCTAssertEqual(picked.map { $0.name.split(separator: "/").last.map(String.init) }, ["a.pdf"], "an engine kind this build cannot read is not collected")
    }

    /// A door that fails or answers nothing during a folder pick is not an empty folder: the walk lists
    /// the folder's reports with today's kinds, and they go on as a failed door's files did before.
    func testAFailedDoorIsNotAnEmptyFolder_US52_AC19() async throws {
        let folder = try Self.folder("Failed door")
        defer { try? FileManager.default.removeItem(at: folder) }
        try Self.png.write(to: folder.appending(path: "lab.pdf"))
        let picked = try await LabFileReader.picked(folder) { files, members in
            LabFileReader.Rules(answer: nil, files: files, members: members)
        }
        XCTAssertEqual(picked.map(\.name), ["\(folder.lastPathComponent)/lab.pdf"], "listed, never the folder-empty refusal")
    }

    /// US-52 AC24: the PDF page-text threshold comes with the engine's limits. A page above it goes as text, one at
    /// or under it as a scan; an engine before the field reads as 50, today's engine sends 50, and a value is held to 1...50.
    func testTheTextThresholdComesFromTheEngineAndAnOlderEngineReads50_US52_AC24() throws {
        func limits(_ extra: String?) -> LabFileReader.Limits {
            LabFileReader.Rules(answer: Self.answer(files: [], members: [], limits: extra, fileTypes: nil), files: [], members: []).limits
        }
        XCTAssertEqual(LabFileReader.Limits.today.textPageThreshold, 50)
        XCTAssertEqual(limits(nil).textPageThreshold, 50, "an engine before the field reads as 50")
        XCTAssertEqual(limits(#""textPageThreshold":20"#).textPageThreshold, 20)
        XCTAssertEqual(limits(#""textPageThreshold":0"#).textPageThreshold, 1)
        XCTAssertEqual(limits(#""textPageThreshold":500"#).textPageThreshold, 50)
        let engine = try HealthEngine()
        XCTAssertEqual(engine.blocking { $0.uploadRules(files: [], members: []) }.limits.textPageThreshold, 50, "today's engine sends 50")

        // A page of about 30 characters: a scan at 50 (an older engine), text at an engine's 20.
        let pdf = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 600, height: 800)).pdfData { context in
            context.beginPage()
            ("Ferritin 80 ug/L ref 30 to 400" as NSString).draw(at: CGPoint(x: 20, y: 20), withAttributes: [.font: UIFont.systemFont(ofSize: 12)])
        }
        func pageType(_ extra: String?) throws -> String? {
            let rules = LabFileReader.Rules(file: { _, _ in .keep }, member: { _ in .keep }, maxMemberBytes: 1 << 20, maxMembers: 1, maxTotalBytes: 1 << 20,
                                            limits: limits(extra))
            return try LabFileReader.document(from: pdf, name: "r.pdf", rules: rules).pages.first?.type
        }
        XCTAssertEqual(try pageType(nil), "image", "at or under 50 characters: a scan")
        XCTAssertEqual(try pageType(#""textPageThreshold":20"#), "text", "above the engine's 20: text")
    }

    func testScanSizeAndQuality_US52_AC26() throws {
        let bounds = CGRect(x: 0, y: 0, width: 400, height: 300)
        let pdf = UIGraphicsPDFRenderer(bounds: bounds).pdfData { context in
            context.beginPage()
            context.cgContext.fill(CGRect(x: 25, y: 25, width: 121, height: 123))
        }
        let files = [File(name: "scan.pdf", bytes: pdf.count)]
        func rules(_ limits: String?) -> LabFileReader.Rules {
            .init(answer: Self.answer(files: files, members: [], limits: limits, fileTypes: nil), files: files, members: [])
        }
        let older = rules(nil).limits
        XCTAssertEqual(older.pdfRenderScale, 1.5)
        XCTAssertEqual(older.pdfMaxRenderSide, 2000)
        XCTAssertEqual(older.pdfJpegQuality, 0.8)
        let read = rules(#""pdfRenderScale":1.25,"pdfMaxRenderSide":200,"pdfJpegQuality":0.4"#)
        XCTAssertEqual(read.limits.thumbnailSize(CGSize(width: 80, height: 40)), CGSize(width: 100, height: 50))
        let size = CGSize(width: 200, height: 150)
        XCTAssertEqual(read.limits.thumbnailSize(bounds.size), size)
        let document = try LabFileReader.document(from: pdf, name: "scan.pdf", rules: read)
        let scan = try XCTUnwrap(document.pages.first)
        let data = try XCTUnwrap(Data(base64Encoded: scan.content))
        XCTAssertEqual(try XCTUnwrap(UIImage(data: data)).size, size)
        let source = try XCTUnwrap(PDFDocument(data: pdf))
        let image = try XCTUnwrap(source.page(at: 0)).thumbnail(of: size, for: .mediaBox)
        XCTAssertEqual(data, try XCTUnwrap(LabFileReader.jpeg(image, longSide: 200, quality: 0.4)))
        XCTAssertNotEqual(data, LabFileReader.jpeg(image, longSide: 200))
    }

    /// A page turned 90 or 270 degrees keeps main's size: the cap is taken on the page as shown.
    func testRotatedScanKeepsItsSize_US52_AC26() throws {
        let table: [(rotation: Int, size: CGSize)] = [
            (0, CGSize(width: 2000, height: 1500)), (90, CGSize(width: 1500, height: 2000)),
            (180, CGSize(width: 2000, height: 1500)), (270, CGSize(width: 1500, height: 2000)),
        ]
        for row in table {
            let bounds = CGRect(x: 0, y: 0, width: 4032, height: 3024)
            let drawn = UIGraphicsPDFRenderer(bounds: bounds).pdfData { context in
                context.beginPage()
                context.cgContext.fill(CGRect(x: 100, y: 100, width: 400, height: 300))
            }
            let source = try XCTUnwrap(PDFDocument(data: drawn))
            try XCTUnwrap(source.page(at: 0)).rotation = row.rotation
            let pdf = try XCTUnwrap(source.dataRepresentation())
            XCTAssertEqual(PDFDocument(data: pdf)?.page(at: 0)?.rotation, row.rotation, "the /Rotate is in the file")
            let files = [File(name: "scan.pdf", bytes: pdf.count)]
            let rules = LabFileReader.Rules(answer: Self.answer(files: files, members: [], limits: nil, fileTypes: nil), files: files, members: [])
            let scan = try XCTUnwrap(try LabFileReader.document(from: pdf, name: "scan.pdf", rules: rules).pages.first)
            let image = try XCTUnwrap(Data(base64Encoded: scan.content).flatMap(UIImage.init(data:)))
            XCTAssertEqual(image.size, row.size, "rotation \(row.rotation)")
        }
    }

    /// An engine's value above today's is held to it; zero or less reads as today's.
    func testScanLimitsAreHeldAtOrBelowToday_US52_AC26() {
        let files = [File(name: "scan.pdf", bytes: 1)]
        func limits(_ text: String) -> LabFileReader.Limits {
            LabFileReader.Rules(answer: Self.answer(files: files, members: [], limits: text, fileTypes: nil), files: files, members: []).limits
        }
        for text in [#""pdfRenderScale":3,"pdfMaxRenderSide":5000,"pdfJpegQuality":1"#,
                     #""pdfRenderScale":0,"pdfMaxRenderSide":0,"pdfJpegQuality":-1"#] {
            let read = limits(text)
            XCTAssertEqual(read.pdfRenderScale, 1.5, text)
            XCTAssertEqual(read.pdfJpegQuality, 0.8, text)
            XCTAssertEqual(read.pdfMaxRenderSide, text.contains("5000") ? 2000 : 1, text)
        }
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
