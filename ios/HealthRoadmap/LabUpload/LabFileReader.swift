import Foundation
import PDFKit
import UIKit

/// Turns a picked file into the pages the server reads (US-52 AC7), the way the
/// web does (widget-src/src/lib/pdf-extract.ts, image-resize.ts, zip-extract.ts):
/// a PDF page with text goes as text, a scanned page as a JPEG; a picture as a
/// JPEG; a ZIP's PDFs and pictures one file at a time. The web's limits hold
/// (packages/health-core/src/import-hints.ts: 20 pages, 100,000 characters a page).
enum LabFileReader {
    /// One page as the server's `labImportPageSchema` takes it.
    struct Page: Encodable, Equatable, Sendable {
        let type: String
        let content: String
        let mimeType: String?
    }

    /// Bytes' 'sha256-<hex>', lowercase: the web's sha256Blob (archive-payloads.ts), a row's `contentHash`.
    static func contentHash(_ data: Data) -> String { "sha256-" + ManifestCheck.sha256(data) }

    /// A ZIP member's ZIP and path (`Held.read`).
    struct ZipMember: Sendable {
        let zip: String
        let path: String
    }

    /// One file, ready to send.
    struct Document: Sendable {
        var name: String
        let pages: [Page]
        /// More pages than the website reads, or a page cut short: the review says so.
        let truncated: Bool
    }

    enum Failure: LocalizedError {
        case unreadable(String), unsupported(String), tooLarge(String), folderTooLarge, folderEmpty, folderTooBig, empty
        var errorDescription: String? {
            switch self {
            case .unreadable(let name): "\(name) could not be opened."
            case .unsupported(let name): "\(name) is not a PDF, JPEG, PNG, HEIC or ZIP."
            case .tooLarge(let name): "\(name) is larger than the website's limit (10 MB a file, 20 MB a ZIP of up to 200 files)."
            case .folderTooLarge: "This folder holds more than 200 MB of reports. Pick a smaller folder, or the reports one at a time."
            case .folderEmpty: "This folder holds no reports the app can read: no PDF, JPEG, PNG or HEIC."
            case .folderTooBig: "This folder holds more than 5,000 files. Pick a smaller folder."
            case .empty: "There was nothing in this file the app can read."
            }
        }
    }

    /// The web's limits (IMPORT_LIMITS): pages per PDF and characters per text page, read as the
    /// engine's (`Limits`) and these from an engine before them; MB per file, the app's ceiling.
    static let maxPages = 20
    static let maxTextChars = 100_000
    static let maxFileBytes = 10 * 1024 * 1024
    /// A page with this many characters or fewer is a scan: read as the engine's (`Limits.textPageThreshold`,
    /// health-core UPLOAD_LIMITS) and this from an engine before it (US-52 AC24).
    static let textThreshold = 50

    /// The report files in a folder and the folders inside it, with their listed sizes (nil
    /// when not given), walked under a file coordinator so a File Provider lists the folder
    /// onto the phone first (re-check N1). The walk stops at `maxFolderEntries`.
    static func listed(_ folder: URL, kinds: [String: String]) throws -> [(url: URL, size: Int?)] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey]
        var refused: NSError?
        var walked: Result<[(url: URL, size: Int?)], Error> = .failure(Failure.unreadable(folder.lastPathComponent))
        NSFileCoordinator().coordinate(readingItemAt: folder, options: [], error: &refused) { folder in
            walked = Result {
                let walk = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants])
                var found: [(url: URL, size: Int?)] = []
                var entries = 0
                while let next = walk?.nextObject() {
                    entries += 1
                    guard entries <= maxFolderEntries else { throw Failure.folderTooBig }
                    guard let file = next as? URL, isReport(file.path, kinds: kinds),
                          let values = try? file.resourceValues(forKeys: Set(keys)), values.isRegularFile == true else { continue }
                    found.append((file, values.fileSize))
                }
                return found
            }
        }
        if refused != nil { throw Failure.unreadable(folder.lastPathComponent) }
        return try walked.get()
    }

    /// A file's listed size, before any read; 0 when the system does not say.
    static func size(of url: URL) -> Int {
        (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    }

    /// A file's bytes, read through a file coordinator so a File Provider (Dropbox, Google
    /// Drive) or iCloud placeholder downloads first (adversary R4), read whole inside it.
    static func coordinatedData(_ url: URL) throws -> Data {
        var refused: NSError?
        var read: Result<Data, Error> = .failure(Failure.unreadable(url.lastPathComponent))
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &refused) { url in
            read = Result { try Data(contentsOf: url) }
        }
        guard refused == nil, let data = try? read.get() else { throw Failure.unreadable(url.lastPathComponent) }
        return data
    }

    /// A report file by its name: one of the engine's `kinds` (`Limits.fileTypes`), not hidden.
    static func isReport(_ path: String, kinds: [String: String]) -> Bool {
        lastComponent(path).first != "." && kinds[pathExtension(path)] != nil
    }

    /// The web's file cap for a ZIP or folder.
    static let maxFolderFiles = 200
    /// The most entries a picked folder's walk looks at, files and folders alike.
    static let maxFolderEntries = 5_000
    /// The most a ZIP's members, or a folder's reports, may hold in all.
    static let maxFolderBytes = 200 * 1024 * 1024

    /// One file's pages, as picked or as a ZIP member (`Held.convert`). `redrawn`: the bytes are a
    /// JPEG this app drew (`picked(photo:)`), so they carry no metadata and go as they are; every
    /// other picture is redrawn and re-encoded, which strips its metadata (a location, a device).
    static func document(from data: Data, name: String, rules: Rules, redrawn: Bool = false) throws -> Document {
        switch rules.file(name, data.count) {
        case .tooLarge: throw Failure.tooLarge(name)
        case .keep: break
        default: throw Failure.unsupported(name)
        }
        let ext = pathExtension(name)
        let read: Document
        switch ext {
        case "pdf": read = try pdf(data, name: name, limits: rules.limits)
        case "jpg", "jpeg", "png", "heic":
            guard let image = UIImage(data: data) else { throw Failure.unreadable(name) }
            guard let page = redrawn ? Page(type: "image", content: data.base64EncodedString(), mimeType: "image/jpeg") : jpegPage(image, longSide: rules.limits.photoPx)
            else { throw Failure.unreadable(name) }
            read = Document(name: name, pages: [page], truncated: false)
        default: throw Failure.unsupported(name)
        }
        return read
    }

    /// The type a browser gives a picked file of each kind, kept with the original: the kinds `document`
    /// reads, `Limits.today`'s, and the most an engine's `fileTypes` may name.
    static let mimeTypes = ["pdf": "application/pdf", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "heic": "image/heic"]

    private static func pdf(_ data: Data, name: String, limits: Limits) throws -> Document {
        guard let pdf = PDFDocument(data: data), pdf.pageCount > 0 else { throw Failure.unreadable(name) }
        let count = min(pdf.pageCount, limits.pdfPages)
        var pages: [Page] = []
        var cut = false
        for index in 0..<count {
            guard let page = pdf.page(at: index) else { continue }
            let text = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if isTextPage(text, threshold: limits.textPageThreshold) {
                let label = "[Page \(index + 1)/\(pdf.pageCount)]\n"
                // The server counts UTF-16 units, as JavaScript does.
                let limit = max(0, limits.textPageChars - label.utf16.count)
                let (kept, truncated) = cutText(text, limit: limit)
                cut = cut || truncated
                pages.append(Page(type: "text", content: label + kept, mimeType: nil))
            } else if let jpeg = scanPage(page, limits: limits) {
                pages.append(jpeg)
            }
        }
        guard !pages.isEmpty else { throw Failure.empty }
        return Document(name: name, pages: pages, truncated: cut || pdf.pageCount > count)
    }

    static func isTextPage(_ text: String, threshold: Int) -> Bool { text.count > threshold }

    /// Text cut to at most `limit` UTF-16 units on the web's boundary (packages/health-core/src/cut-text.ts, US-12 AC13):
    /// the last line end, else the last space, else the limit backed out of a number and a surrogate pair.
    static func cutText(_ text: String, limit: Int) -> (String, Bool) {
        let units = Array(text.utf16)
        guard units.count > limit else { return (text, false) }
        let head = units[...limit]
        var end = limit
        if let line = head.lastIndex(of: 10), line > 0 {
            end = line
        } else if let space = head.lastIndex(where: isSpace), space > 0 {
            end = space
        } else {
            while end > 0, isNumberPart(units[end - 1]), isNumberPart(units[end]) { end -= 1 }
            if end > 0, UTF16.isLeadSurrogate(units[end - 1]) { end -= 1 }
        }
        return (String(decoding: units[..<end], as: UTF16.self), true)
    }

    /// JavaScript's `\s`: its white space and line ends, so no next-line character.
    private static func isSpace(_ unit: UInt16) -> Bool {
        (9...13).contains(unit) || (0x2000...0x200A).contains(unit)
            || [32, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF].contains(unit)
    }

    /// JavaScript's `[\d.,]`.
    private static func isNumberPart(_ unit: UInt16) -> Bool { (48...57).contains(unit) || unit == 46 || unit == 44 }

    /// A scanned page, its size capped before PDFKit draws it, at the engine's JPEG quality (US-52 AC26).
    /// The cap is taken on the page as shown: a page turned 90 or 270 degrees swaps its sides.
    private static func scanPage(_ page: PDFPage, limits: Limits) -> Page? {
        let box = page.bounds(for: .mediaBox).size
        let size = page.rotation % 180 == 0 ? box : CGSize(width: box.height, height: box.width)
        guard size.width > 0, size.height > 0 else { return nil }
        let image = page.thumbnail(of: limits.thumbnailSize(size), for: .mediaBox)
        return jpegPage(image, longSide: min(limits.photoPx, limits.pdfMaxRenderSide), quality: CGFloat(limits.pdfJpegQuality))
    }

    /// A JPEG at `quality`, the long side at most `longSide` points (the engine's photoPx), as base64.
    static func jpegPage(_ image: UIImage, longSide: Int = Limits.today.photoPx, quality: CGFloat = 0.8) -> Page? {
        jpeg(image, longSide: CGFloat(longSide), quality: quality).map { Page(type: "image", content: $0.base64EncodedString(), mimeType: "image/jpeg") }
    }

    /// The picture as a JPEG at `quality` (0.8), the long side at most `longSide` (2,000) points.
    static func jpeg(_ image: UIImage, longSide: CGFloat = 2000, quality: CGFloat = 0.8) -> Data? {
        let longest = max(image.size.width, image.size.height)
        let scale = longest > longSide ? longSide / longest : 1
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
            .jpegData(compressionQuality: quality)
    }
}
