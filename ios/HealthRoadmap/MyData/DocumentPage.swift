import QuickLook
import SwiftUI

struct DocumentSections: View {
    let store: RecordStore
    let documents: MyData.Documents

    var body: some View {
        section(.scanResults(), anchor: "documents.scans", documents.scans, showsType: false)
        section(.documents(), anchor: "documents.others", documents.others, showsType: true)
    }

    @ViewBuilder
    private func section(_ title: SectionTitle, anchor: String, _ documents: [MyData.Document], showsType: Bool) -> some View {
        if !documents.isEmpty {
            TopicHeading(title, anchor: anchor)
            BandCard(documents, padding: 16) { document in
                NavigationLink { DocumentPage(store: store, document: document) } label: { DocumentRow(document: document, showsType: showsType) }
                    .padding(.vertical, 10)
            }
        }
    }
}

struct DocumentRow: View {
    let document: MyData.Document
    let showsType: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(document.title)
            Text(showsType ? "\(document.typeLabel) · \(document.dayText)" : document.dayText)
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .padding(.vertical, 2)
    }
}

struct DocumentPage: View {
    let store: RecordStore
    let document: MyData.Document
    @State private var original: DocumentOriginal = .idle
    /// Effect handle, never read as the mode. Cancel when the page goes so nothing is written.
    @State private var reading: Task<Void, Never>?

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    Text(document.title).font(.title2.bold())
                    Text(document.dayText).foregroundStyle(.secondary)
                    if let file = document.sourceFileName {
                        Text(file).font(.footnote).foregroundStyle(.secondary)
                    }
                    if document.original != nil {
                        Button(action: openOriginal) {
                            HStack(spacing: 8) {
                                Label("View original file", systemImage: "doc.viewfinder")
                                if original == .opening { ProgressView() }
                            }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .disabled(original == .opening)
                        .padding(.top, 6)
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 8, leading: 4, bottom: 0, trailing: 4))
            }
            if !document.content.isEmpty {
                Section { DocumentText(markdown: document.content, title: document.title, sent: document.blocks?.blocks).padding(.vertical, 6) }
            }
        }
        .listStyle(.insetGrouped)
        .contentMargins(.top, 0, for: .scrollContent)
        .navigationTitle(document.typeLabel)
        .navigationBarTitleDisplayMode(.inline)
        .messageAlert("Original not opened", Binding(
            get: { if case .failed(let words) = original { words } else { nil } },
            set: { if $0 == nil { send(.dismissed) } }))
        .quickLookPreview(Binding(
            get: { if case .showing(let url) = original { url } else { nil } },
            set: { if $0 == nil { send(.closed) } }))
        .onChange(of: original) { old, _ in if case .showing(let url) = old { Self.remove(url) } }
        // A closed app can leave copies behind. Sweep only with no preview of our own.
        .onAppear { if !original.keepsCopies { Self.sweep() } }
        .onDisappear { reading?.cancel() }
    }

    private func send(_ event: DocumentOriginal.Event) {
        original = DocumentOriginal.transition(original, event)
    }

    private func openOriginal() {
        guard let file = document.original else { return }
        let next = DocumentOriginal.transition(original, .open)
        guard next != original else { return }
        original = next
        let id = document.id
        reading = Task {
            let opened = await Self.fetch(file) { [store] in await store.original(of: id) }
            switch opened {
            case .preview(let url)? where !Task.isCancelled: send(.opened(url))
            case .preview(let url)?: Self.remove(url); send(.cancelled)
            case .problem(let words)?: send(.missing(words))
            case nil: send(.cancelled)
            }
        }
    }

    enum Opened: Equatable {
        case preview(URL)
        case problem(String)
    }

    /// Nil when cancelled during the read. Nothing is written.
    static func fetch(_ original: MyData.Document.Original, in folder: URL = originals,
                      read: () async -> RecordStore.Original) async -> Opened? {
        // The engine decides which files can open. No preview name means no preview.
        guard let name = original.previewName else {
            return .problem("This kind of file cannot be shown on the iPhone. Open it from your cloud storage.")
        }
        let result = await read()
        guard !Task.isCancelled else { return nil }
        switch result {
        case .file(let data):
            guard let url = try? write(data, named: name, in: folder) else { return .problem(couldNotLoad) }
            return .preview(url)
        case .noCloud: return .problem("The original is kept in your cloud storage. Connect it in Sync to open it here.")
        case .failed(let failure): return .problem(words(failure))
        }
    }

    static func words(_ failure: RecordStore.Failure) -> String {
        switch failure {
        case .signIn: "Your cloud storage needs you to sign in again. Sign in from Sync, then try again."
        case .unreachable: "Your cloud storage could not be reached. Check your connection, then try again."
        case .opening: "Your record is still opening from your cloud storage. Try again in a moment."
        case .missing: "This document's original is no longer in your cloud storage."
        case .unavailable: couldNotLoad
        }
    }

    static let couldNotLoad = "Could not load the original file from your cloud storage."

    nonisolated static var originals: URL { FileManager.default.temporaryDirectory.appending(path: "originals", directoryHint: .isDirectory) }

    /// Quick Look reads the kind from the file name.
    /// Protect the file while the phone is locked.
    static func write(_ data: Data, named name: String, in folder: URL = originals) throws -> URL {
        let own = folder.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
        let file = (name as NSString).lastPathComponent
        let url = own.appending(path: file.isEmpty ? "document" : file)
        do {
            // Not atomic: iOS stages an atomic save outside this folder.
            try data.write(to: url, options: .completeFileProtection)
        } catch {
            try? FileManager.default.removeItem(at: own)
            throw error
        }
        return url
    }

    /// Remove the health document as soon as its preview closes.
    private static func remove(_ url: URL?) {
        guard let url else { return }
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }

    nonisolated static func sweep(_ folder: URL = originals) {
        try? FileManager.default.removeItem(at: folder)
    }
}

/// Links are plain text because the words come from an uploaded file.
struct DocumentText: View {
    let markdown: String
    var title: String? = nil
    /// Nil when the page must split the markdown itself.
    var sent: [Block]? = nil

    enum Block: Equatable, Hashable, Sendable {
        case heading(level: Int, text: String)
        case bullet(String)
        case numbered(String, String)
        /// The first row is the header.
        case table([[String]])
        case paragraph(String)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array((sent ?? Self.blocks(markdown, title: title)).enumerated()), id: \.offset) { _, block in
                switch block {
                case .heading(let level, let text):
                    Text(Self.inline(text)).font(level <= 1 ? .title3.bold() : level == 2 ? .headline : .subheadline.bold())
                        .accessibilityAddTraits(.isHeader)
                case .bullet(let text):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•"); Text(Self.inline(text)) }
                case .numbered(let number, let text):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text(number).monospacedDigit(); Text(Self.inline(text)) }
                case .table(let rows):
                    ViewThatFits(in: .horizontal) {
                        Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                                GridRow {
                                    ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                                        Text(Self.inline(cell)).fontWeight(index == 0 ? .semibold : nil).fixedSize()
                                    }
                                }
                                if index == 0 { Divider() }
                            }
                        }
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(Array(Self.stacked(rows).enumerated()), id: \.offset) { _, row in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(Self.inline(row.name)).fontWeight(.semibold)
                                    Text(Self.inline(row.rest)).foregroundStyle(.secondary)
                                }
                                // ViewThatFits otherwise cuts off the last line.
                                .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                    .font(.subheadline)
                case .paragraph(let text):
                    Text(Self.inline(text))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
    }

    static func stacked(_ rows: [[String]]) -> [(name: String, rest: String)] {
        guard let header = rows.first else { return [] }
        return rows.dropFirst().map { row in
            let rest = row.dropFirst().enumerated().map { index, cell in
                let label = index + 1 < header.count ? header[index + 1] : ""
                return label.isEmpty ? cell : "\(label) \(cell)"
            }
            return (row.first ?? "", rest.joined(separator: " · "))
        }
    }

    static func blocks(_ markdown: String, title: String?) -> [Block] {
        let all = blocks(markdown)
        if let title, case .heading(_, let text) = all.first,
           text.trimmingCharacters(in: .whitespaces).caseInsensitiveCompare(title.trimmingCharacters(in: .whitespaces)) == .orderedSame {
            return Array(all.dropFirst())
        }
        return all
    }

    static func blocks(_ markdown: String) -> [Block] {
        var blocks: [Block] = []
        var paragraph: [String] = []
        var table: [[String]] = []
        func flush() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
            if !table.isEmpty { blocks.append(.table(table)); table = [] }
        }
        for raw in markdown.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.count > 1, line.hasPrefix("|"), line.hasSuffix("|") {
                if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
                if line.allSatisfy({ "|-: ".contains($0) }) { continue }
                table.append(line.dropFirst().dropLast().split(separator: "|", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) })
                continue
            }
            if !table.isEmpty { blocks.append(.table(table)); table = [] }
            if line.isEmpty { flush(); continue }
            if let match = line.firstMatch(of: /^(#{1,6})\s+(.+)$/) {
                flush()
                blocks.append(.heading(level: match.1.count, text: String(match.2)))
            } else if let match = line.firstMatch(of: /^[-*+]\s+(.+)$/) {
                flush()
                blocks.append(.bullet(String(match.1)))
            } else if let match = line.firstMatch(of: /^(\d+[.)])\s+(.+)$/) {
                flush()
                blocks.append(.numbered(String(match.1), String(match.2)))
            } else {
                paragraph.append(line)
            }
        }
        flush()
        return blocks
    }

    static func inline(_ text: String) -> AttributedString {
        var string = (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
        for run in string.runs where run.link != nil { string[run.range].link = nil }
        return string
    }
}

/// An unknown kind or wrong type makes the whole set of blocks nil.
struct SentBlocks: Decodable, Hashable, Sendable {
    let blocks: [DocumentText.Block]?

    init(from decoder: Decoder) throws {
        guard let groups = try? [ShelfBlock](from: decoder) else { blocks = nil; return }
        var rows: [DocumentText.Block] = []
        for group in groups {
            switch group {
            case .heading(let level, let text): rows.append(.heading(level: level, text: text))
            case .paragraph(let text): rows.append(.paragraph(text))
            case .bullets(let items): rows += items.map { .bullet($0) }
            case .numbered(let items): rows += items.map { .numbered($0.marker, $0.text) }
            case .table(let cells): rows.append(.table(cells))
            case .unknown: blocks = nil; return
            }
        }
        blocks = rows
    }
}
