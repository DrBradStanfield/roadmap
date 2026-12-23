import UIKit

/// Keep picked files as bytes until the engine converts them to pages.
/// Keep folder reads and scans off the main thread because they can be large.
extension LabFileReader {
    @concurrent
    static func picked(_ url: URL, ask: AskRules) async throws -> [UploadRunner.Picked] {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        if url.hasDirectoryPath { return try await picked(folder: url, ask: ask) }
        let name = url.lastPathComponent, listed = size(of: url)
        if await ask([UploadFile(name: name, bytes: listed)], []).file(name, listed) == .tooLarge { return [unread(name, listed)] }
        return [UploadRunner.Picked(name: name, data: try coordinatedData(url))]
    }

    /// Empty data stands for a file too large to read. The engine refuses it by listed size.
    private static func unread(_ name: String, _ bytes: Int) -> UploadRunner.Picked {
        UploadRunner.Picked(name: name, data: Data(), bytes: bytes)
    }

    /// Check every listed size before reading. The folder's files are held in memory together.
    static func picked(folder: URL, maxBytes: Int = maxFolderBytes, ask: AskRules) async throws -> [UploadRunner.Picked] {
        let limits = await ask([], []).limits
        let files = try listed(folder, kinds: limits.fileTypes).sorted { $0.url.path.localizedStandardCompare($1.url.path) == .orderedAscending }
            .prefix(limits.filesPerPick)
        guard !files.isEmpty else { throw Failure.folderEmpty }
        let named = { (url: URL) in "\(folder.lastPathComponent)/\(url.path.dropFirst(folder.path.count).trimmingCharacters(in: CharacterSet(charactersIn: "/")))" }
        // A missing size is unknown. Check the actual bytes as files are read.
        let sized = files.compactMap { file in file.size.map { UploadFile(name: named(file.url), bytes: $0) } }
        let rules = await ask(sized, [])
        let tooLarge = { (file: (url: URL, size: Int?)) in file.size.map { rules.file(named(file.url), $0) == .tooLarge } ?? false }
        guard files.filter({ !tooLarge($0) }).reduce(0, { $0 + ($1.size ?? 0) }) <= maxBytes else { throw Failure.folderTooLarge }
        var picked: [UploadRunner.Picked] = []
        var bytes = 0
        for file in files {
            try Task.checkCancellation()
            if tooLarge(file), let size = file.size { picked.append(unread(named(file.url), size)); continue }
            let data = try coordinatedData(file.url)
            bytes += data.count
            guard bytes <= maxBytes else { throw Failure.folderTooLarge }
            picked.append(UploadRunner.Picked(name: named(file.url), data: data))
        }
        return picked
    }

    @concurrent
    static func picked(photo data: Data, working: (@Sendable () -> Void)? = nil) async throws -> UploadRunner.Picked {
        working?()
        guard let image = UIImage(data: data), let resized = jpeg(image) else { throw Failure.unreadable("The photo") }
        return UploadRunner.Picked(name: "Photo.jpg", data: resized, keepsOriginal: false, redrawn: true)
    }

    /// An iCloud Photos original may be unavailable offline. Never show the system error.
    @concurrent
    static func picked(photoLoad load: @Sendable () async throws -> Data?) async throws -> UploadRunner.Picked {
        guard let data = try? await load() else { throw Failure.unreadable("The photo") }
        return try await picked(photo: data)
    }

    /// Send the same JPEGs used to build the size-checked PDF. Never redraw them.
    @concurrent
    static func picked(scan images: [UIImage], ask: AskRules? = nil, working: (@Sendable () -> Void)? = nil) async throws -> UploadRunner.Picked {
        working?()
        let pageCap = await ask?([], []).limits.pdfPages ?? Limits.today.pdfPages
        let name = "Scanned report.pdf", kept = Array(images.prefix(pageCap)), cut = images.count > pageCap
        var scan = try scanPDF(kept, cut: cut, longSide: 2000, quality: 0.8)
        if let ask {
            for (longSide, quality) in scanSteps {
                guard await ask([UploadFile(name: name, bytes: scan.pdf.count)], []).file(name, scan.pdf.count) == .tooLarge else { break }
                try Task.checkCancellation()
                scan = try scanPDF(kept, cut: cut, longSide: longSide, quality: quality)
            }
        }
        let pages = scan.jpegs.map { Page(type: "image", content: $0.base64EncodedString(), mimeType: "image/jpeg") }
        return UploadRunner.Picked(name: name, data: scan.pdf, keepsOriginal: false, pages: Document(name: name, pages: pages, truncated: cut))
    }

    static let scanSteps: [(longSide: CGFloat, quality: CGFloat)] = [(2000, 0.65), (2000, 0.5), (1600, 0.5)]

    /// `longSide` is in points. A blank 1-point page signals that the scan was cut.
    private static func scanPDF(_ images: [UIImage], cut: Bool, longSide: CGFloat, quality: CGFloat) throws -> (pdf: Data, jpegs: [Data]) {
        let jpegs = images.compactMap { jpeg($0, longSide: longSide, quality: quality) }
        let pages = jpegs.compactMap(UIImage.init(data:))
        guard let first = pages.first else { throw Failure.unreadable("Scanned report") }
        let pdf = UIGraphicsPDFRenderer(bounds: CGRect(origin: .zero, size: first.size)).pdfData { context in
            for page in pages {
                context.beginPage(withBounds: CGRect(origin: .zero, size: page.size), pageInfo: [:])
                page.draw(in: CGRect(origin: .zero, size: page.size))
            }
            if cut { context.beginPage(withBounds: CGRect(x: 0, y: 0, width: 1, height: 1), pageInfo: [:]) }
        }
        return (pdf, jpegs)
    }
}
