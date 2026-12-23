import Foundation

extension LabFileReader {
    struct UploadFile: Encodable, Hashable, Sendable {
        let name: String
        let bytes: Int
    }

    typealias Verdict = UploadVerdict

    /// `today` caps reader limits and supplies defaults for fields an older engine omits.
    struct Limits: Equatable, Sendable {
        let pdfPages: Int
        let textPageChars: Int
        let photoPx: Int // Long side in pixels.
        let filesPerPick: Int // Files per folder.
        let fileTypes: [String: String] // File kind to MIME type.
        /// Above this, a PDF page goes as text.
        var textPageThreshold = textThreshold
        var pdfRenderScale = 1.5
        var pdfMaxRenderSide = 2000
        var pdfJpegQuality = 0.8

        func thumbnailSize(_ page: CGSize) -> CGSize {
            let scale = min(CGFloat(pdfRenderScale), CGFloat(pdfMaxRenderSide) / max(page.width, page.height))
            return CGSize(width: page.width * scale, height: page.height * scale)
        }

        static let today = Limits(pdfPages: maxPages, textPageChars: maxTextChars, photoPx: 2000, filesPerPick: maxFolderFiles, fileTypes: mimeTypes)
    }

    /// Ask for every file and ZIP member before checking it. Only those requested can be kept.
    /// If uploadVerdictsJson is missing or unreadable, keep nothing. Never copy the rules into Swift.
    struct Rules: Sendable {
        let file: @Sendable (_ name: String, _ bytes: Int) -> Verdict
        let member: @Sendable (_ path: String) -> Verdict
        /// ZIP caps: inflated bytes per member, members kept, total bytes kept.
        let maxMemberBytes: Int
        let maxMembers: Int
        let maxTotalBytes: Int
        let limits: Limits

        /// Keep today's limits so a folder walk still lists reports when the engine call fails.
        static let none = Rules(file: { _, _ in .unsupported }, member: { _ in .hidden }, maxMemberBytes: 0, maxMembers: 0, maxTotalBytes: 0)

        /// Match names by Unicode scalars as the engine reads them.
        /// Keep only kinds this build reads so a later engine's new kind is never collected.
        init(answer: String?, files: [UploadFile], members: [String]) {
            guard let answer, let read = try? HealthEngine.readUploadVerdictsJson(answer),
                  read.files.count == files.count, read.zipMembers.count == members.count,
                  (1...maxFileBytes).contains(read.limits.fileBytes), (1...maxFolderFiles).contains(read.limits.zipMembers),
                  (1...maxFolderBytes).contains(read.limits.folderBytes)
            else { self = .none; return }
            let scalars: @Sendable (String) -> [UInt32] = { $0.unicodeScalars.map(\.value) }
            struct Key: Hashable { let name: [UInt32]; let bytes: Int }
            let fileVerdicts = Dictionary(zip(files.map { Key(name: scalars($0.name), bytes: $0.bytes) }, read.files), uniquingKeysWith: { first, _ in first })
            let memberVerdicts = Dictionary(zip(members.map(scalars), read.zipMembers), uniquingKeysWith: { first, _ in first })
            let today = Limits.today, held = { (value: Int?, cap: Int) in value.map { min(max($0, 1), cap) } ?? cap }
            let bounded = { (value: Double?, cap: Double) in value.flatMap { $0 > 0 ? min($0, cap) : nil } ?? cap }
            let kinds = read.fileTypes.flatMap { $0.isEmpty ? nil : $0 } ?? today.fileTypes
            let limits = Limits(pdfPages: held(read.limits.pdfPages, today.pdfPages), textPageChars: held(read.limits.textPageChars, today.textPageChars),
                                photoPx: held(read.limits.photoPx, today.photoPx), filesPerPick: held(read.limits.filesPerPick, today.filesPerPick),
                                fileTypes: kinds.filter { mimeTypes[$0.key] != nil },
                                textPageThreshold: held(read.limits.textPageThreshold, today.textPageThreshold),
                                pdfRenderScale: bounded(read.limits.pdfRenderScale, today.pdfRenderScale),
                                pdfMaxRenderSide: held(read.limits.pdfMaxRenderSide, today.pdfMaxRenderSide),
                                pdfJpegQuality: bounded(read.limits.pdfJpegQuality, today.pdfJpegQuality))
            self.init(file: { name, bytes in fileVerdicts[Key(name: scalars(name), bytes: bytes)] ?? .unsupported },
                      member: { path in memberVerdicts[scalars(path)] ?? .hidden },
                      maxMemberBytes: read.limits.fileBytes, maxMembers: read.limits.zipMembers, maxTotalBytes: read.limits.folderBytes, limits: limits)
        }

        init(file: @escaping @Sendable (String, Int) -> Verdict, member: @escaping @Sendable (String) -> Verdict,
             maxMemberBytes: Int, maxMembers: Int, maxTotalBytes: Int, limits: Limits = .today) {
            self.file = file
            self.member = member
            self.maxMemberBytes = maxMemberBytes
            self.maxMembers = maxMembers
            self.maxTotalBytes = maxTotalBytes
            self.limits = limits
        }
    }

    typealias AskRules = @Sendable (_ files: [UploadFile], _ members: [String]) async -> Rules

    /// Uses Unicode scalars so a combining mark never hides "/" or a leading ".", matching health-core.
    static func lastComponent(_ path: String) -> Substring.UnicodeScalarView {
        let scalars = Substring(path).unicodeScalars
        return scalars.lastIndex(of: "/").map { scalars[scalars.index(after: $0)...] } ?? scalars
    }

    static func pathExtension(_ path: String) -> String {
        let last = lastComponent(path)
        guard let dot = last.lastIndex(of: "."), dot != last.startIndex else { return "" }
        return String(last[last.index(after: dot)...]).lowercased()
    }
}

extension HealthEngine {
    func uploadRules(files: [LabFileReader.UploadFile], members: [String]) -> LabFileReader.Rules {
        struct Request: Encodable { let files: [LabFileReader.UploadFile]; let zipMembers: [String] }
        let request = (try? JSONEncoder().encode(Request(files: files, zipMembers: members))).map { String(decoding: $0, as: UTF8.self) }
        let answer = request.flatMap { try? doorUploadVerdictsJson(request: $0) }
        return LabFileReader.Rules(answer: answer, files: files, members: members)
    }
}
