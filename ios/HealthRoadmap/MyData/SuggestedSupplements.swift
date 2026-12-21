import SwiftUI

/// The Supplements topic's suggested list (US-80), drawn as the engine gives it (`myData.supplements.list`, health-core
/// supplement-list.ts `shownSupplements` over the US overlay's menu). A row is a tick and a card: the tick saves or stops
/// a supplement row keyed by the row's key, through the supplement save every sheet uses; the card opens the row's
/// explainer, or a product's card. Which rows show, which are ticked, the Powder and Capsules rule and every word are
/// the engine's. Then the person's other supplements, ticked, "Add a supplement", the stopped ones, and the lines under
/// the list. The web twin: widget-src/src/components/SuggestedSupplements.tsx inside SupplementsSection.tsx.
struct SuggestedSupplementsSection: View {
    let store: RecordStore
    let supplements: SupplementsView
    let list: SupplementList
    /// The add control's words (`SupplementParts.add`).
    let add: String
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    /// Opens a supplement's sheet or the add sheet, held by MyDataView (US-73 AC17).
    let show: (MyDataView.Up) -> Void
    /// Scrolls My health to a row by its key: a card closed from its floating Close comes back into view (US-80 AC20).
    var reveal: (String) -> Void = { _ in }
    /// A tick, an untick or a "Which one?" name: one save at a time; a refusal's words show in the alert.
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        if !list.rows.isEmpty || list.group?.rows.isEmpty == false { rowsCard }
        Section {
            ForEach(supplements.active.filter { list.others.contains($0.key) }) { row in
                HStack(spacing: 0) {
                    SupplementTick(title: row.name, ticked: true, busy: state.busy) { save(Self.stop(row)) }
                    Button { show(.supplement(row)) } label: { SupplementRow(row: row) }
                        .tint(.primary)
                }
            }
            Button { show(.sheet(.addSupplement)) } label: { Label(add, systemImage: "plus.circle.fill") }
        } footer: {
            if supplements.stopped.isEmpty { lines }
        }
        .listSectionSpacing(.compact)
        .refusalAlert(Binding(get: { state.message }, set: { if $0 == nil { SheetSave.send(&state, .wordsStale) } }))
        if !supplements.stopped.isEmpty {
            StoppedSupplements(rows: supplements.stopped, busy: state.busy) { save(.supplement(key: $0.key, name: $0.name, dose: $0.dose, unit: $0.unit, stopped: false)) }
            if !list.lines.isEmpty { Section {} footer: { lines } }
        }
    }

    /// The ownership line under the list (US-80 AC14), never the FDA line, which sits in the page's disclaimer (G1).
    @ViewBuilder
    private var lines: some View {
        if !list.lines.isEmpty {
            VStack(alignment: .leading, spacing: 6) { ForEach(list.lines, id: \.self) { Text($0) } }
                .accessibilityIdentifier("supplements.lines")
        }
    }

    /// The rows in one card, the plan cards' ground and hairlines, then, in the same card, "Not in the capsules" over its
    /// rows while it shows (the web's too). Each row is its own list row, with the card's corners on the first and last,
    /// so a closed card can be scrolled back to.
    private var rowsCard: some View {
        let group = list.group?.rows ?? []
        let rows = list.rows + group
        return Section {
            ForEach(rows) { row in
                let first = row.id == rows.first?.id, last = row.id == rows.last?.id
                VStack(alignment: .leading, spacing: 0) {
                    if !first { Divider().padding(.leading, 16) }
                    if let title = list.group?.title, row.id == group.first?.id {
                        PartHeading(text: title).font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 2)
                    }
                    SuggestedSupplementRow(row: row, words: list.words, active: supplements.active.first { $0.key == (row.savedKey ?? row.key) }, busy: state.busy,
                                           tick: { save(Self.edit(row, ticked: $0, supplements: supplements)) },
                                           rename: { name in rename(row, name) }, openDose: { show(.supplement($0)) },
                                           closed: { reveal(row.key) })
                }
                .background(Color(.secondarySystemGroupedBackground), in: UnevenRoundedRectangle(
                    topLeadingRadius: first ? 20 : 0, bottomLeadingRadius: last ? 20 : 0,
                    bottomTrailingRadius: last ? 20 : 0, topTrailingRadius: first ? 20 : 0, style: .continuous))
                .listRowInsets(EdgeInsets(top: first ? 6 : 0, leading: 0, bottom: last ? 6 : 0, trailing: 0))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                .id(row.key)
            }
        }
        .listSectionSpacing(.compact)
    }

    /// Not a sheet: the section stays open, so a save goes back to editing.
    static let closes = false

    private func save(_ edit: FormEdit) {
        guard SheetSave.send(&state, .tapped) else { return }
        Task {
            let result = saved(await store.apply(.form(edit)))
            SheetSave.send(&state, .landed(result, closes: Self.closes, asks: .never))
        }
    }

    /// "Which one?" (US-80 AC5): the typed name, as health-core cuts it (the add search's own door), becomes the row's
    /// saved name; nothing typed gives the row's own name back. The key stays the row's.
    private func rename(_ row: SupplementListRow, _ typed: String) {
        guard let active = supplements.active.first(where: { $0.key == (row.savedKey ?? row.key) }) else { return }
        Task {
            let search = try? await store.engine.supplementSearch(search: typed, choices: [], taken: [])
            guard let name = Self.typedName(search, row: row), name != active.name else { return }
            save(.supplement(key: active.key, name: name, dose: active.dose, unit: active.unit, stopped: false))
        }
    }

    /// The name "Which one?" saves: the engine's typed name, or the row's own when nothing is typed. Nil from an engine
    /// without the search door, which saves nothing.
    nonisolated static func typedName(_ search: SupplementSearch?, row: SupplementListRow) -> String? {
        guard let search else { return nil }
        if search.state == "empty" { return row.name }
        return search.options.first { $0.kind == "custom" }?.name
    }

    /// What a tick saves (US-80 AC5): a row stopped before comes back as it was, as "Taking again" does; a new product row
    /// saves its name and no dose; a new generic row its name and the add list's dose for its key. An untick stops the
    /// active row (status "stopped", a history row), as the supplement sheet's Stop does.
    nonisolated static func edit(_ row: SupplementListRow, ticked: Bool, supplements: SupplementsView) -> FormEdit {
        // The record row that ticks it: its own key, or an older typed entry with its name (AC25).
        if !ticked, let active = supplements.active.first(where: { $0.key == (row.savedKey ?? row.key) }) { return stop(active) }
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

/// One row of the list: its tick, then its card (title, line), which opens the row's explainer or its
/// product's card. A ticked generic row shows the person's saved row (name, since when, dose), which opens today's
/// supplement sheet for the dose, and "Which one?".
private struct SuggestedSupplementRow: View {
    let row: SupplementListRow
    let words: SupplementListWords
    /// The person's active row with this key, when ticked.
    let active: SupplementsView.Row?
    let busy: Bool
    let tick: (Bool) -> Void
    let rename: (String) -> Void
    let openDose: (SupplementsView.Row) -> Void
    /// After the floating Close shuts the card: the list scrolls the row back into view.
    let closed: () -> Void
    @State private var open = false
    @Environment(\.listVisibleBottom) private var visibleBottom
    /// The Close's tap height; its capsule is drawn smaller, so it hides little of the text being read.
    @ScaledMetric(relativeTo: .footnote) private var closeHeight: CGFloat = 44
    /// The title's first line, which the tick centres on at every text size (the headline's line height).
    @ScaledMetric(relativeTo: .headline) private var titleLine: CGFloat = 22

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // The tick leads the title row; the opened card below takes the card's full width (owner 2026-12-21).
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

    /// A tick on a closed row that confirms in its card (the drink, US-80 AC24) opens the card, whose warning comes first
    /// and whose own control adds it; every other tick saves, and an untick stops.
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

    /// While the opened card runs past the bottom of the screen, a compact Close sits at the trailing edge just above the
    /// tab bar, so the card can be shut without scrolling to its end (owner 2026-12-21); it closes the card and brings the
    /// row back into view. VoiceOver reaches the same Close as an action on the card's texts (AC20).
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
    /// The y, in the window, where My health's list stops showing (the tab bar's top); nil outside My health.
    @Entry var listVisibleBottom: CGFloat? = nil
}

/// A tick: 44 points square to the touch, its state said to VoiceOver as ticked or not, the row's title as its label.
/// Given a title's `line` height, it is drawn that tall, centred on the title's first line at every text size, and its
/// 44-point touch area reaches above and below without making the row taller.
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
                .frame(width: side, height: height)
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

/// "Which one? (optional)": a brand typed here becomes the row's saved name when the box is left or Return is pressed.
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

/// The stopped supplements, each with "Taking again" (US-25 AC21e).
struct StoppedSupplements: View {
    let rows: [SupplementsView.Row]
    let busy: Bool
    let take: (SupplementsView.Row) -> Void

    var body: some View {
        Section {
            ForEach(rows) { row in
                HStack {
                    SupplementRow(row: row, stopped: true).foregroundStyle(.secondary)
                    Button("Taking again") { take(row) }
                        .disabled(busy)
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
            }
        } header: {
            Text("Stopped")
        } footer: {
            Text("Kept in your record with the day you stopped.")
        }
    }
}
