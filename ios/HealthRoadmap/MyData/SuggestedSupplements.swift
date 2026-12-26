import SwiftUI

struct SuggestedSupplementsSection: View {
    let store: RecordStore
    let supplements: SupplementsView
    let list: SupplementList
    /// The add control's words.
    let add: String
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    let show: (MyDataView.Up) -> Void
    /// Scrolls a row back into view by key after the floating Close.
    var reveal: (String) -> Void = { _ in }
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)
    @State private var renameRefused: String?

    var body: some View {
        let others = supplements.active.filter { list.others.contains($0.key) }
        Section {
            listRows
            BandCard(others, below: 1 + supplements.stopped.count) { row in
                HStack(spacing: 0) {
                    SupplementTick(title: row.name, ticked: true, busy: state.busy) { save { _ in Self.stop(row) } }
                    Button { show(.supplement(row)) } label: { SupplementRow(row: row).padding(.leading, 8).padding(.trailing, 16).padding(.vertical, 12) }
                        .buttonStyle(.plain)
                }
            }
            AddRow(title: add) { show(.sheet(.addSupplement)) }.bandRow(BandRow(others.count, of: others.count + 1 + supplements.stopped.count))
            StoppedSupplements(rows: supplements.stopped, above: others.count + 1, busy: state.busy) { row in
                save { _ in .supplement(key: row.key, name: row.name, dose: row.dose, unit: row.unit, stopped: false) }
            }
            lines
        }
        .refusalAlert(Binding(get: { state.message ?? renameRefused }, set: { if $0 == nil { SheetSave.send(&state, .wordsStale); renameRefused = nil } }))
    }

    /// The ownership line goes here. The FDA line belongs in the page's disclaimer.
    @ViewBuilder
    private var lines: some View {
        if !list.lines.isEmpty {
            BandNote { ForEach(list.lines, id: \.self) { Text($0) } }
                .accessibilityIdentifier("supplements.lines")
        }
    }

    private var listRows: some View {
        let group = list.group?.rows ?? []
        return BandCard(list.rows + group) { row in
            VStack(alignment: .leading, spacing: 0) {
                if let title = list.group?.title, row.id == group.first?.id {
                    CardLabel(text: title)
                }
                SuggestedSupplementRow(row: row, words: list.words, active: Self.active(row, supplements), busy: state.busy,
                                       tick: { ticked in save { Self.edit(row, ticked: ticked, supplements: $0) } },
                                       rename: { name in rename(row, name) }, openDose: { show(.supplement($0)) },
                                       closed: { reveal(row.key) })
            }
            .id(row.key)
        }
    }

    static let closes = false

    private func save(_ edit: @escaping (SupplementsView) -> FormEdit?) {
        guard SheetSave.send(&state, .tapped) else { return }
        Task {
            let result = await store.apply(inTurn: { store.myData.flatMap { edit($0.supplements) } }).map(saved)
            SheetSave.send(&state, .landed(result ?? .saved(), closes: Self.closes, asks: .never))
        }
    }

    /// Holds no tick back: the store saves each change in the order made.
    private func rename(_ row: SupplementListRow, _ typed: String) {
        Task {
            if case .refused(let words, _) = await store.apply(inTurn: { await Self.renamed(row, typed, in: store) }).map(saved) { renameRefused = words }
        }
    }

    static func renamed(_ row: SupplementListRow, _ typed: String, in store: RecordStore) async -> FormEdit? {
        guard let active = (store.myData?.supplements).flatMap({ active(row, $0) }),
              let name = typedName(try? await store.engine.supplementSearch(search: typed, choices: [], taken: []), row: row), name != active.name else { return nil }
        return .supplement(key: active.key, name: name, dose: active.dose, unit: active.unit, stopped: false)
    }

    /// The saved key may belong to an older typed entry with this name.
    nonisolated static func active(_ row: SupplementListRow, _ supplements: SupplementsView) -> SupplementsView.Row? {
        supplements.active.first { $0.key == (row.savedKey ?? row.key) }
    }

    nonisolated static func typedName(_ search: SupplementSearch?, row: SupplementListRow) -> String? {
        guard let search else { return nil }
        if search.state == "empty" { return row.name }
        return search.options.first { $0.kind == "custom" }?.name
    }

    /// A stopped row comes back as it was. An untick must keep it in history.
    nonisolated static func edit(_ row: SupplementListRow, ticked: Bool, supplements: SupplementsView) -> FormEdit? {
        guard ticked else { return active(row, supplements).map(stop) }
        if let before = supplements.stopped.first(where: { $0.key == row.key }) {
            return .supplement(key: row.key, name: before.name, dose: before.dose, unit: before.unit, stopped: false)
        }
        let preset = row.dose ? supplements.choices.first { $0.key == row.key } : nil
        return .supplement(key: row.key, name: row.name, dose: preset?.dose, unit: preset?.unit, stopped: false)
    }

    nonisolated static func stop(_ row: SupplementsView.Row) -> FormEdit {
        .supplement(key: row.key, name: row.name, dose: row.dose, unit: row.unit, stopped: true)
    }
}

private struct SuggestedSupplementRow: View {
    let row: SupplementListRow
    let words: SupplementListWords
    let active: SupplementsView.Row?
    let busy: Bool
    let tick: (Bool) -> Void
    let rename: (String) -> Void
    let openDose: (SupplementsView.Row) -> Void
    let closed: () -> Void
    @State private var open = false
    @Environment(\.listVisibleBottom) private var visibleBottom
    /// The Close's tap height. Its capsule is drawn smaller.
    @ScaledMetric(relativeTo: .footnote) private var closeHeight: CGFloat = 44
    @ScaledMetric(relativeTo: .headline) private var titleLine: CGFloat = 22
    @ScaledMetric(relativeTo: .footnote) private var closeRoom: CGFloat = 68
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SuggestionRow(title: row.title, line: row.line, details: row.card,
                          extra: row.product.map { product in
                              AnyView(SupplementProductBody(product: product, words: words,
                                                            confirm: row.confirmInCard == true && !row.ticked ? { tick(true) } : nil,
                                                            close: { shut() }))
                          },
                          lead: AnyView(SupplementTick(title: row.title, ticked: row.ticked, busy: busy, line: titleLine, action: tapTick)
                            .padding(.leading, -16).padding(.trailing, 8)),
                          open: $open)
                .environment(\.linkRoom, typeSize.isAccessibilitySize ? 0 : closeRoom)
            if row.ticked, row.dose, let active {
                VStack(alignment: .leading, spacing: 8) {
                    Button { openDose(active) } label: { SupplementRow(row: active, named: active.name != row.name).frame(minHeight: 44) }
                        .buttonStyle(.plain)
                    WhichOne(words: words, saved: active.name == row.name ? "" : active.name, rename: rename)
                }
                .padding(.leading, 52)
                .padding([.trailing, .bottom], 16)
            }
        }
        .overlay(alignment: .topTrailing) { if open { floatingClose } }
    }

    /// When confirmation is required, the card's warning must come before the save.
    private func tapTick() {
        if !row.ticked, row.confirmInCard == true {
            withAnimation(.spring(duration: 0.35, bounce: 0.2)) { open = true }
        } else {
            tick(!row.ticked)
        }
    }

    private func shut() {
        withAnimation(.spring(duration: 0.35, bounce: 0.2)) { open = false }
        closed()
    }

    private var floatingClose: some View {
        GeometryReader { geometry in
            let frame = geometry.frame(in: .global)
            if let bottom = visibleBottom, frame.maxY > bottom + 8, frame.minY < bottom - closeHeight * 3 {
                Button(action: shut) {
                    Text("Close").font(.footnote.weight(.semibold)).foregroundStyle(.white)
                        .padding(.horizontal, 14).padding(.vertical, 7)
                        .background(Color.accentColor, in: Capsule())
                        .shadow(color: .black.opacity(0.2), radius: 3, y: 1)
                        .frame(minWidth: 44, minHeight: closeHeight)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close \(row.title)")
                .accessibilityIdentifier("supplements.floatingClose")
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.trailing, 8)
                .offset(y: bottom - frame.minY - closeHeight - 4)
            }
        }
    }
}

extension EnvironmentValues {
    /// Window y at the top of the tab bar. Nil outside My health.
    @Entry var listVisibleBottom: CGFloat? = nil
    /// Kept clear at the trailing edge of source links, where a floating Close passes over them.
    @Entry var linkRoom: CGFloat = 0
}

struct SupplementTick: View {
    let title: String
    let ticked: Bool
    let busy: Bool
    var line: CGFloat?
    let action: () -> Void
    @ScaledMetric(relativeTo: .title2) private var side: CGFloat = 44

    var body: some View {
        let height = line ?? side
        let slack = max(0, (side - height) / 2)
        Button(action: action) {
            Image(systemName: ticked ? "checkmark.circle.fill" : "circle")
                .font(.title2)
                .foregroundStyle(ticked ? Color.accentColor : Color.secondary)
                .padding(.leading, 16)
                .frame(width: side, height: height, alignment: .leading)
                .contentShape(Path(CGRect(x: 0, y: -slack, width: side, height: height + 2 * slack)))
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .sensoryFeedback(.selection, trigger: ticked)
        .accessibilityLabel(title)
        .accessibilityValue(ticked ? "Ticked" : "Not ticked")
        .accessibilityHint(ticked ? "Stops it in your supplements" : "Adds it to your supplements")
        .accessibilityAddTraits(ticked ? .isSelected : [])
        .accessibilityIdentifier("supplements.tick")
    }
}

private struct WhichOne: View {
    let words: SupplementListWords
    /// The name saved, when it is not the row's own.
    let saved: String
    let rename: (String) -> Void
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(words.whichOne).font(.subheadline).foregroundStyle(.secondary)
            TextField(words.placeholder, text: $text)
                .focused($focused)
                .padding(.horizontal, 10)
                .frame(minHeight: 44)
                .background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 10))
                .contentShape(.rect)
                .simultaneousGesture(TapGesture().onEnded { focused = true })
                .analyticsMasked()
                .submitLabel(.done)
                .onSubmit { if text != saved { rename(text) } }
                .onChange(of: focused) { _, now in if !now, text != saved { rename(text) } }
                .accessibilityLabel(words.whichOne)
                .accessibilityIdentifier("supplements.whichOne")
        }
        .onAppear { text = saved }
        .onChange(of: saved) { _, now in if !focused { text = now } }
    }
}

extension SupplementListRow: Identifiable {
    var id: String { key }
}

extension SupplementInsideRow: Identifiable {
    var id: String { title }
}

struct StoppedSupplements: View {
    let rows: [SupplementsView.Row]
    /// The rows of the same card over these.
    let above: Int
    let busy: Bool
    let take: (SupplementsView.Row) -> Void

    var body: some View {
        if !rows.isEmpty {
            BandCard(rows, above: above) { row in
                VStack(alignment: .leading, spacing: 0) {
                    if row.id == rows.first?.id { CardLabel(text: "Stopped") }
                    HStack {
                        SupplementRow(row: row, stopped: true).foregroundStyle(.secondary)
                        Button("Taking again") { take(row) }
                            .disabled(busy)
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                    }
                    .padding(.horizontal, 16).padding(.vertical, 12)
                }
            }
            BandNote { Text("Kept in your record with the day you stopped.") }
        }
    }
}
