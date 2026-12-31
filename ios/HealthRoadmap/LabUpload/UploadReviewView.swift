import SwiftUI

extension UploadViewFit {
    func documentHint(in page: UploadView) -> String {
        page.documents?.rows.first { $0.fileId == fileId }?.title ?? ""
    }
}

/// Keep engine strings plain. Only letter bodies go through `DocumentText`.
struct UploadReviewView: View {
    let page: UploadView
    let send: (UploadAction) -> Void
    /// The letter's Markdown as saved, or nil if unreadable.
    let letter: (String) async -> String?
    let finish: () -> Void
    /// The Inbox's second way out: these files are never offered again.
    struct Decline {
        let label: String
        let disabled: Bool
        let action: () -> Void
    }
    var decline: Decline?
    /// Save was tapped and its outcome has yet to appear.
    var saveClaimed = false

    @Environment(\.analytics) private var analytics
    @State private var showAll = false
    /// Nil until the person opens or closes it: open while a letter has a screening row to answer.
    @State private var documentsOpen: Bool?
    @State private var openLetters: Set<String> = []
    @State private var notSavedOpen = false
    /// Open date pickers keyed by "day:<fileId>", "date:<fileId>" or "fit:<fileId>".
    @State private var picking: [String: Picking] = [:]
    /// Day in YYYY-MM-DD. Never assume a day before the first tap.
    private struct Picking { var day: String? }
    @State private var titles: [String: String] = [:]
    @State private var letters: [String: String] = [:]

    init(page: UploadView, send: @escaping (UploadAction) -> Void, letter: @escaping (String) async -> String?,
         open letters: Set<String> = [], saveClaimed: Bool = false, decline: Decline? = nil, finish: @escaping () -> Void) {
        self.page = page
        self.saveClaimed = saveClaimed
        self.decline = decline
        self.send = send
        self.letter = letter
        self.finish = finish
        _showAll = State(initialValue: !letters.isEmpty)
        _documentsOpen = State(initialValue: letters.isEmpty ? nil : true)
        _openLetters = State(initialValue: letters)
    }

    var body: some View {
        List {
            if let done = page.done {
                Section {
                    Text(verbatim: done.line).font(.headline)
                    if let archived = done.archived { Text(verbatim: archived) }
                    if let unstored = done.unstored { Text(verbatim: unstored).foregroundStyle(.secondary) }
                    ForEach(done.skipped ?? [], id: \.self) { Text(verbatim: $0).foregroundStyle(Color.status("attention")) }
                    ForEach(done.notSaved ?? [], id: \.self) { Text(verbatim: $0).foregroundStyle(Color.status("attention")) }
                }
                ForEach(page.identifiedSections, id: \.id) { if case .notSaved = $0.section { section($0.section) } }
                Section { filesRow }
            } else {
                Section {
                    Text(verbatim: page.summary)
                        .font(.title3.weight(.semibold))
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 0, trailing: 20))
                    if let alreadySaved = page.alreadySaved {
                        Text(verbatim: alreadySaved)
                            .foregroundStyle(.secondary)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 0, trailing: 20))
                    }
                    if let refused = page.refused {
                        Text(verbatim: refused)
                            .foregroundStyle(Color.status("attention"))
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 0, trailing: 20))
                    }
                }
                if let progress = page.progress { progressSection(progress) }
                Group {
                    ForEach(page.identifiedSections, id: \.id) { section($0.section) }
                    ForEach(page.fits ?? []) { fitSection($0) }
                    if !page.notices.isEmpty {
                        Section { ForEach(page.notices) { fileLine($0.name, $0.line) } }
                    }
                    Section {
                        if let sure = page.sure { sureRow(sure) }
                        if let documents = page.documents { documentsRow(documents) }
                        filesRow
                    }
                }
                .disabled(!editable || saveClaimed)
            }
        }
        .safeAreaInset(edge: .bottom) { bottomBar }
        .frame(maxWidth: 700)
        .frame(maxWidth: .infinity)
        .background(Color(.systemGroupedBackground))
        .accessibilityIdentifier("upload.review")
    }

    private func progressSection(_ progress: UploadViewProgress) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Text(verbatim: progress.line)
                ProgressView(value: Double(progress.done), total: Double(max(progress.total, 1)))
                    .accessibilityHidden(true)
                if let zip = progress.zip { Text(verbatim: zip).font(.footnote).foregroundStyle(.secondary) }
            }
            .accessibilityElement(children: .combine)
            if let stop = page.stop {
                Button { send(.stop) } label: { Text(verbatim: stop.label) }
                    .disabled(saveClaimed)
                    .accessibilityIdentifier("upload.stop")
            }
        }
    }

    @ViewBuilder
    private func section(_ section: UploadViewSection) -> some View {
        switch section {
        case .undated(let fileId, let title, let label, let name, let choose, let chosen):
            Section {
                Text(verbatim: name)
                if let chosen {
                    chosenDay(chosen, label: label) { send(.testDay(fileId: fileId, day: $0)) }
                } else {
                    datePicker(key: "day:\(fileId)", label: label, opens: choose ?? label) {
                        send(.testDay(fileId: fileId, day: $0))
                    }
                }
            } header: { Text(verbatim: title) }
        case .unsure(let title, let footer, let rows):
            Section {
                ForEach(rows) { valueRow($0) }
            } header: { Text(verbatim: title) } footer: { Text(verbatim: footer) }
        case .failed(let title, let rows, let retry):
            Section {
                ForEach(rows) { fileLine($0.name, $0.line) }
                if let retry {
                    Button { send(.retryAll) } label: { Text(verbatim: retry) }.accessibilityIdentifier("upload.retry")
                }
            } header: { Text(verbatim: title) }
        case .notSaved(let title, let lines, let footer):
            Section {
                DisclosureGroup(isExpanded: opened($notSavedOpen, .labReviewNotSavedOpened)) {
                    ForEach(Array(lines.enumerated()), id: \.offset) { Text(verbatim: $0.element).font(.footnote) }
                    Text(verbatim: footer).font(.footnote).foregroundStyle(.secondary)
                } label: { Text(verbatim: title) }
            }
        case .unknown:
            EmptyView()
        }
    }

    @ViewBuilder
    private func valueRow(_ row: UploadViewValueRow) -> some View {
        if let replace = row.replace, let held = row.replaces {
            VStack(alignment: .leading, spacing: 8) {
                valueText(row)
                if let held = row.held { Text(verbatim: held).font(.body.monospacedDigit()).foregroundStyle(.secondary) }
                Toggle(isOn: Binding(get: { row.replacing ?? false }, set: { on in
                    send(.replace(fileId: row.fileId, ref: row.ref, correctsId: on ? held : nil))
                })) { Text(verbatim: replace) }
                    .accessibilityLabel(Text(verbatim: row.replaceLabel ?? replace))
            }
        } else if row.conflict != nil {
            valueText(row)
        } else {
            Toggle(isOn: Binding(get: { row.ticked }, set: { on in
                if !on { analytics?.event(.labReviewUntick) }
                send(.tick(fileId: row.fileId, ref: row.ref, on: on))
            })) { valueText(row) }
        }
    }

    private func valueText(_ row: UploadViewValueRow) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: row.label)
            if let value = row.value { Text(verbatim: [value, row.unit ?? ""].filter { !$0.isEmpty }.joined(separator: " ")).font(.body.monospacedDigit()) }
            if let dayLine = row.dayLine { Text(verbatim: dayLine).font(.caption).foregroundStyle(.secondary) }
            ForEach([row.question, row.unitNote, row.copy].compactMap { $0 }, id: \.self) { Text(verbatim: $0).font(.caption).foregroundStyle(.secondary) }
            ForEach([row.conflict, row.error].compactMap { $0 }, id: \.self) {
                Text(verbatim: $0).font(.caption).foregroundStyle(Color.status("attention"))
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func fitSection(_ fit: UploadViewFit) -> some View {
        Section {
            Text(verbatim: page.files.rows.first { $0.fileId == fit.fileId }?.name ?? "").foregroundStyle(.secondary)
            if let tick = fit.screening {
                tickRows(fit, tick)
            } else {
                fitText(fit)
            }
            if let line = fit.line { Text(verbatim: line).font(.subheadline) }
        }
    }

    @ViewBuilder
    private func tickRows(_ fit: UploadViewFit, _ tick: UploadViewFitTick) -> some View {
        let hint = Text(verbatim: fit.documentHint(in: page))
        Toggle(isOn: Binding(get: { tick.checked }, set: { send(.fitTick(fileId: fit.fileId, on: $0)) })) { fitText(fit) }
            .disabled(tick.disabled)
            .accessibilityHint(hint)
        dayPicker(fit)
            .accessibilityHint(hint)
        if let result = tick.result {
            Picker(selection: Binding(get: { result.value }, set: { send(.fitResult(fileId: fit.fileId, value: $0)) })) {
                ForEach(result.options) { Text(verbatim: $0.label).tag($0.value) }
            } label: { Text(verbatim: result.label) }
            .accessibilityHint(hint)
            if let hint = result.hint { Text(verbatim: hint).font(.footnote).foregroundStyle(.secondary) }
        }
    }

    private func fitText(_ fit: UploadViewFit) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: fit.title)
            if let printed = fit.printed { Text(verbatim: printed).foregroundStyle(.secondary) }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func dayPicker(_ fit: UploadViewFit) -> some View {
        if let day = fit.day, let label = fit.dayLabel {
            chosenDay(day, label: label) { send(.documentDate(fileId: fit.fileId, day: $0)) }
        } else if let opens = fit.pickerLine {
            datePicker(key: "fit:\(fit.fileId)", label: fit.dayLabel ?? opens, opens: opens) { send(.documentDate(fileId: fit.fileId, day: $0)) }
        }
    }

    private func fileLine(_ name: String, _ line: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: name)
            Text(verbatim: line).font(.footnote).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }

    private func sureRow(_ sure: UploadViewSure) -> some View {
        DisclosureGroup(isExpanded: opened($showAll, .labReviewShowAll)) {
            ForEach(sure.rows) { valueRow($0) }
        } label: {
            let toggle = showAll ? sure.hide ?? sure.showAll : sure.showAll
            ViewThatFits(in: .horizontal) {
                HStack { Text(verbatim: sure.line); Spacer(); Text(verbatim: toggle).foregroundStyle(.tint) }
                VStack(alignment: .leading, spacing: 2) { Text(verbatim: sure.line); Text(verbatim: toggle).foregroundStyle(.tint) }
            }
        }
    }

    private func documentsRow(_ documents: UploadViewDocuments) -> some View {
        DisclosureGroup(isExpanded: Binding(get: { documentsOpen ?? (page.letters != nil) }, set: { documentsOpen = $0 })) {
            ForEach(documents.rows) { document in
                let row = page.letters?.first { $0.fileId == document.fileId }
                DisclosureGroup(isExpanded: Binding(get: { openLetters.contains(document.fileId) }, set: { open in
                    if open { openLetters.insert(document.fileId) } else { openLetters.remove(document.fileId) }
                })) {
                    letterBody(document, documents, dated: row?.screening != nil)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: document.title)
                        Text(verbatim: document.kind).font(.footnote).foregroundStyle(.secondary)
                        Text(verbatim: document.date).font(.footnote).foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                }
                if let row {
                    if let tick = row.screening { tickRows(row, tick) }
                    if let line = row.line { Text(verbatim: line).font(.subheadline) }
                }
            }
        } label: { Text(verbatim: documents.line) }
    }

    /// `dated`: the letter's screening row already draws the date.
    @ViewBuilder
    private func letterBody(_ document: UploadViewDocument, _ documents: UploadViewDocuments, dated: Bool) -> some View {
        TextField(document.title, text: title(document))
            .onSubmit { commitTitles() }
            .onDisappear { if editable { commitTitles() } }
            .submitLabel(.done)
            .analyticsMasked()
            .accessibilityLabel(Text(verbatim: document.title))
        if let kinds = documents.kinds, let key = document.kindKey {
            Picker(selection: Binding(get: { key }, set: { send(.kind(fileId: document.fileId, key: $0)) })) {
                ForEach(kinds) { Text(verbatim: $0.word).tag($0.key) }
            } label: { Text(verbatim: document.kind) }
            .labelsHidden()
        }
        if document.dateKnown, let day = document.day {
            if !dated {
                chosenDay(day, label: document.date) { send(.documentDate(fileId: document.fileId, day: $0)) }
                    .labelsHidden()
            }
            if let remove = documents.removeDate {
                Button { send(.documentDate(fileId: document.fileId, day: nil)) } label: { Text(verbatim: remove) }
            }
        } else if !dated, let set = documents.setDate {
            datePicker(key: "date:\(document.fileId)", label: document.date, opens: set) { send(.documentDate(fileId: document.fileId, day: $0)) }
        }
        if let markdown = letters[document.fileId] {
            DocumentText(markdown: markdown, title: document.title)
        } else {
            ProgressView()
                .frame(maxWidth: .infinity)
                .task { if let text = await letter(document.fileId) { letters[document.fileId] = text } }
        }
    }

    @ViewBuilder
    private func chosenDay(_ day: String, label: String, choose: @escaping (String) -> Void) -> some View {
        if let date = DayText.noon(day) {
            DatePicker(selection: Binding(get: { date }, set: { choose(DayText.iso($0)) }), in: ...Date.now, displayedComponents: .date) { Text(verbatim: label) }
        }
    }

    @ViewBuilder
    private func datePicker(key: String, label: String, opens: String, choose: @escaping (String) -> Void) -> some View {
        if let open = picking[key] {
            DayCalendar(picked: { picking[key] = .init(day: $0) }, label: label)
            if let done = page.doneLabel {
                Button {
                    picking[key] = nil
                    if let day = open.day { choose(day) }
                } label: { Text(verbatim: done) }
                .disabled(open.day == nil)
            }
        } else {
            Button { picking[key] = .init(day: nil) } label: { Text(verbatim: opens) }
        }
    }

    private var filesRow: some View {
        DisclosureGroup {
            ForEach(page.files.rows) { fileLine($0.name, $0.status) }
        } label: { Text(verbatim: page.files.row) }
    }

    @ViewBuilder private var bottomBar: some View {
        VStack(spacing: 6) {
            if page.done != nil, let label = page.doneLabel {
                Button(action: finish) { Text(verbatim: label) }
                    .buttonStyle(.accent)
                    .accessibilityIdentifier("upload.done")
            } else {
                Button {
                    // Send unfinished titles before Save. Events run in order.
                    if editable { commitTitles() }
                    send(.save)
                } label: { Text(verbatim: page.save.label) }
                    .buttonStyle(.accent)
                    .disabled(!page.save.enabled || saveClaimed)
                    .accessibilityIdentifier("upload.save")
                if let why = page.save.why { Text(verbatim: why).font(.footnote).foregroundStyle(.secondary) }
                if let error = page.save.error { Text(verbatim: error).font(.footnote).foregroundStyle(Color.status("attention")) }
                if let decline {
                    Button(action: decline.action) { Text(verbatim: decline.label).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle()) }
                        .disabled(decline.disabled)
                }
            }
        }
        .frame(maxWidth: 400)
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity)
        .background(.bar)
    }

    private var editable: Bool { page.editable ?? true }

    private func title(_ document: UploadViewDocument) -> Binding<String> {
        Binding(get: { titles[document.fileId] ?? document.title }, set: { titles[document.fileId] = $0 })
    }

    private func commitTitles() {
        let current = Dictionary(uniqueKeysWithValues: (page.documents?.rows ?? []).map { ($0.fileId, $0.title) })
        for (fileId, typed) in titles where !typed.isEmpty && typed != current[fileId] { send(.title(fileId: fileId, title: typed)) }
        titles = [:]
    }

    /// Never log counts or values when a disclosure opens.
    private func opened(_ flag: Binding<Bool>, _ event: Analytics.Event) -> Binding<Bool> {
        Binding(get: { flag.wrappedValue }, set: { open in
            if open && !flag.wrappedValue { analytics?.event(event) }
            flag.wrappedValue = open
        })
    }
}
