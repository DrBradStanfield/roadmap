import QuickLook
import SwiftUI

/// The letters and scan results at the foot of My health, as the web lists them (US-73 AC12,
/// HealthRecordsSection): "Scan results", then "Documents", each with a topic's heading and a row
/// each, newest first; a heading only when it has a row; a row opens its page.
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
            Section {
                ForEach(documents) { document in
                    NavigationLink { DocumentPage(store: store, document: document) } label: { DocumentRow(document: document, showsType: showsType) }
                }
            }
            .listSectionSpacing(.compact)
        }
    }
}

/// A letter's or scan result's row at the foot of My health (US-73 AC12): its title, then its day,
/// and under Documents its kind, as the web's row shows its badge (HealthRecordsSection).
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

/// One document's page (US-73 AC12; the web's DocumentLightbox, US-14): its kind, day and file
/// name, the text read from it, and its original from the cloud when the cloud holds one. The
/// text is the extraction's markdown, drawn as SwiftUI text: no web view, nothing runs.
struct DocumentPage: View {
    let store: RecordStore
    let document: MyData.Document
    /// "View original file": one state (US-14 AC9), changed only through `send`.
    @State private var original: DocumentOriginal = .idle
    /// The read's effect handle, not its mode: cancelled when the page goes, so nothing is written
    /// or shown after (review R2).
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
                    // Up here, not under the letter: at large text the letter runs several screens (design review).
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
        // An alert, not a footer: a footer under the letter sat behind the tab bar (design review).
        .messageAlert("Original not opened", Binding(
            get: { if case .failed(let words) = original { words } else { nil } },
            set: { if $0 == nil { send(.dismissed) } }))
        .quickLookPreview(Binding(
            get: { if case .showing(let url) = original { url } else { nil } },
            set: { if $0 == nil { send(.closed) } }))
        // The copy Quick Look read goes when it closes.
        .onChange(of: original) { old, _ in if case .showing(let url) = old { Self.remove(url) } }
        // Copies a closed app left behind go when a page opens with none of its own (review R2).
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

    /// What tapping "View original file" comes to.
    enum Opened: Equatable {
        case preview(URL)
        case problem(String)
    }

    /// Reads the original and writes it for Quick Look. Nil when the page went away during the
    /// read (its task cancelled): nothing is written (review R2).
    static func fetch(_ original: MyData.Document.Original, in folder: URL = originals,
                      read: () async -> RecordStore.Original) async -> Opened? {
        // The engine decides (US-14 AC14); an older engine sends no name, and nothing opens.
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

    /// What each failure says (PR 972 review R6): what happened, and what to do.
    static func words(_ failure: RecordStore.Failure) -> String {
        switch failure {
        case .signIn: "Your cloud storage needs you to sign in again. Sign in from Sync, then try again."
        case .unreachable: "Your cloud storage could not be reached. Check your connection, then try again."
        case .opening: "Your record is still opening from your cloud storage. Try again in a moment."
        case .missing: "This document's original is no longer in your cloud storage."
        case .unavailable: couldNotLoad
        }
    }

    /// The web's words for an original that would not load (DocumentLightbox).
    static let couldNotLoad = "Could not load the original file from your cloud storage."

    /// Where the copies Quick Look reads live, each in a folder of its own.
    nonisolated static var originals: URL { FileManager.default.temporaryDirectory.appending(path: "originals", directoryHint: .isDirectory) }

    /// The bytes in a folder of their own under `folder`, under the file's own name (Quick Look
    /// reads the kind from it), protected while the phone is locked.
    static func write(_ data: Data, named name: String, in folder: URL = originals) throws -> URL {
        let own = folder.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
        let file = (name as NSString).lastPathComponent
        let url = own.appending(path: file.isEmpty ? "document" : file)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        return url
    }

    /// A health document never stays on the phone longer than its preview.
    private static func remove(_ url: URL?) {
        guard let url else { return }
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }

    /// Every copy left in `folder`.
    nonisolated static func sweep(_ folder: URL = originals) {
        try? FileManager.default.removeItem(at: folder)
    }
}

/// A document's markdown in health-core's blocks (document-blocks.ts, US-14 AC17; the web's viewer draws the same): headings,
/// lists, tables and paragraphs, with bold and italic inside. Links are drawn as plain text: the
/// words come from an uploaded file, so nothing in them opens anything.
struct DocumentText: View {
    let markdown: String
    /// The page's title: a first heading that only repeats it is not drawn again.
    var title: String? = nil
    /// The engine's blocks for `markdown` (health-core documentBlocks, US-14 AC17), drawn when
    /// present; nil from an older engine, and the page splits the markdown itself, the same rules.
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
                    // Columns when they fit; else one block per row, so no value is ever cut off (design review).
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
                                // Wraps in full: ViewThatFits otherwise cut the last line to "Ran…".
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

    /// A table as stacked rows for a narrow screen: each body row's first cell, then its other
    /// cells, each after its header ("Result 2.4 mmol/L · Range <3.0").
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

    /// The markdown's blocks, line by line, for an engine that sends none: a copy of health-core's
    /// documentBlocks with IPHONE_BLOCK_RULES, pinned by DocumentBlocksPinTests; a first heading
    /// that only repeats `title` is left out.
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
                // A separator row (|---|:--:|) draws nothing.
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

    /// Bold, italic and code inside a line; a link keeps its words and loses its target.
    static func inline(_ text: String) -> AttributedString {
        var string = (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
        for run in string.runs where run.link != nil { string[run.range].link = nil }
        return string
    }
}

/// A document's blocks as the engine sends them (myData.documents[].blocks, US-14 AC17), one per
/// list item as the page draws them. `blocks` is nil when the answer holds none this app can read
/// (a kind it does not know, a wrong type), so the page falls back to its own splitter.
struct SentBlocks: Decodable, Hashable, Sendable {
    let blocks: [DocumentText.Block]?

    init(from decoder: Decoder) throws { blocks = (try? [Group](from: decoder))?.flatMap(\.blocks) }

    private struct Group: Decodable {
        let blocks: [DocumentText.Block]
        private struct Item: Decodable { let marker: String; let text: String }
        private enum Key: String, CodingKey { case kind, level, text, items, rows }

        init(from decoder: Decoder) throws {
            let group = try decoder.container(keyedBy: Key.self)
            switch try group.decode(String.self, forKey: .kind) {
            case "heading": blocks = [.heading(level: try group.decode(Int.self, forKey: .level), text: try group.decode(String.self, forKey: .text))]
            case "paragraph": blocks = [.paragraph(try group.decode(String.self, forKey: .text))]
            case "bullets": blocks = try group.decode([String].self, forKey: .items).map { .bullet($0) }
            case "numbered": blocks = try group.decode([Item].self, forKey: .items).map { .numbered($0.marker, $0.text) }
            case "table": blocks = [.table(try group.decode([[String]].self, forKey: .rows))]
            default: throw DecodingError.dataCorruptedError(forKey: .kind, in: group, debugDescription: "a block kind this app does not know")
            }
        }
    }
}
