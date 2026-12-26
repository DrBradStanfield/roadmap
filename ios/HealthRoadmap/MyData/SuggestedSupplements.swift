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
    @State private var saves = SuggestedSupplementSaves()

    var body: some View {
        let others = supplements.active.filter { list.others.contains($0.key) }
        Section {
            listRows
            BandCard(others, below: 1 + supplements.stopped.count) { row in
                HStack(spacing: 0) {
                    SupplementTick(title: row.name, ticked: true, busy: saves.state.busy) { save(.edit(Self.stop(row))) }
                    Button { show(.supplement(row)) } label: { SupplementRow(row: row).padding(.leading, 8).padding(.trailing, 16).padding(.vertical, 12) }
                        .buttonStyle(.plain)
                }
            }
            AddRow(title: add) { show(.sheet(.addSupplement)) }.bandRow(BandRow(others.count, of: others.count + 1 + supplements.stopped.count))
            StoppedSupplements(rows: supplements.stopped, above: others.count + 1, busy: saves.state.busy) { save(.edit(.supplement(key: $0.key, name: $0.name, dose: $0.dose, unit: $0.unit, stopped: false))) }
            lines
        }
        .refusalAlert(Binding(get: { saves.state.message }, set: { if $0 == nil { saves.send(.wordsStale) } }))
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
                SuggestedSupplementRow(row: row, words: list.words, active: Self.active(row, supplements), busy: saves.state.busy,
                                       tick: { save(.tick(row, $0)) },
                                       rename: { save(.rename(row, to: $0)) }, openDose: { show(.supplement($0)) },
                                       closed: { reveal(row.key) })
            }
            .id(row.key)
        }
    }

    private func save(_ change: SuggestedSupplementSaves.Change) {
        saves.submit(.init(change: change, seen: store.pinned ?? store.screen)) { [store, saved] change, seen in
            await Self.apply(change, seen: seen, store: store).map(saved)
        }
    }

    /// Reads the record as it is at this change's turn: an earlier one may have renamed or stopped the row.
    static func apply(_ change: SuggestedSupplementSaves.Change, seen: RecordStore.Screen, store: RecordStore) async -> RecordStore.ApplyResult? {
        let edit: FormEdit
        switch change {
        case .edit(let made): edit = made
        case .tick(let row, let ticked):
            guard let supplements = store.myData?.supplements, ticked || active(row, supplements) != nil else { return nil }
            edit = Self.edit(row, ticked: ticked, supplements: supplements)
        case .rename(let row, let typed):
            let search = try? await store.engine.supplementSearch(search: typed, choices: [], taken: [])
            guard let name = typedName(search, row: row), let active = (store.myData?.supplements).flatMap({ active(row, $0) }), name != active.name else { return nil }
            edit = .supplement(key: active.key, name: name, dose: active.dose, unit: active.unit, stopped: false)
        }
        return await store.apply(.form(edit), as: seen)
    }

    /// The saved key may belong to an older typed entry with this row's name.
    nonisolated static func active(_ row: SupplementListRow, _ supplements: SupplementsView) -> SupplementsView.Row? {
        supplements.active.first { $0.key == (row.savedKey ?? row.key) }
    }

    nonisolated static func typedName(_ search: SupplementSearch?, row: SupplementListRow) -> String? {
        guard let search else { return nil }
        if search.state == "empty" { return row.name }
        return search.options.first { $0.kind == "custom" }?.name
    }

    /// A stopped row comes back as it was. An untick must keep it in history.
    nonisolated static func edit(_ row: SupplementListRow, ticked: Bool, supplements: SupplementsView) -> FormEdit {
        if !ticked, let active = active(row, supplements) { return stop(active) }
        if let before = supplements.stopped.first(where: { $0.key == row.key }) {
            return .supplement(key: row.key, name: before.name, dose: before.dose, unit: before.unit, stopped: false)
        }
        let preset = row.dose ? supplements.choices.first { $0.key == row.key } : nil
        return .supplement(key: row.key, name: row.name, dose: preset?.dose, unit: preset?.unit, stopped: !ticked)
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
            if row.ticked, row.dose, let active {
                VStack(alignment: .leading, spacing: 8) {
                    Button { openDose(active) } label: { SupplementRow(row: active) }
                        .tint(.primary)
                        .frame(minHeight: 44)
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
                .textFieldStyle(.roundedBorder)
                .frame(minHeight: 44)
                .focused($focused)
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
