import SwiftUI

struct MetricDetailView: View {
    @Environment(\.phoneWords) private var phoneWords
    let store: RecordStore
    let row: MyData.Row
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult

    // Nil opens on the narrowest range holding every value.
    @State private var range: ChartRange?
    @State private var scrubbed: Date?
    // First visible day. The opening window ends on the newest value.
    @State private var scrolledTo = Date.distantPast
    @State private var editing: Editing?
    @State private var chartRead: MetricRead.Read
    @State private var lpaRefusal: String?
    @State private var about: LibraryLink?
    @State private var guide: LibraryLink?

    // Capture the row and screen together so the unit label and save agree.
    enum Editing: Identifiable {
        case add(MyData.Row, RecordStore.Screen)
        case correct(MetricHistory.Row, MyData.Row, RecordStore.Screen)
        // Keep the correction id stable when Lp(a) units change.
        // A new id reopens the sheet and drops typed input.
        var id: String {
            switch self {
            case .add: "add"
            case .correct(let value, _, _): value.id
            }
        }
    }

    init(store: RecordStore, row: MyData.Row, saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult) {
        (self.store, self.row, self.saved) = (store, row, saved)
        _chartRead = State(initialValue: .reading(revision: store.revision))
    }

    static func adding(_ row: MyData.Row, in store: RecordStore) -> Editing {
        .add(live(row, in: store) ?? row, store.screen)
    }

    var body: some View {
        List {
            if row.series == nil, let due = store.myData?.testDates?[row.metric] {
                Text(due).foregroundStyle(.secondary)
            }
            switch MetricRead.page(chartRead, revision: store.revision, problem: store.problem, kept: store.shownChart(for: row.metric, series: row.series),
                                   hasReadings: (Self.live(row, in: store) ?? row).latest != nil, screenHasReading: Self.screenHasReading(row, in: store)) {
            case .chart(let chart):
                chartSection(chart)
                Section {
                    NavigationLink(phoneWords.history.all) {
                        AllDataView(store: store, row: row, saved: saved)
                    }
                    unitRow(chart.history)
                }
            case .noDataYet:
                Section { noDataYet }
            case .failed(let failure):
                Section {
                    // Offer a first value only when the screen shows none, to avoid duplicates.
                    if failure == .noneShown {
                        noDataYet
                    } else {
                        Text(MetricRead.couldNotRead(row.label, stillInRecord: failure == .stillInRecord)).foregroundStyle(.secondary)
                    }
                    Button(phoneWords.common.retry, systemImage: "arrow.clockwise") { Task { await readChart() } }
                }
            case .problem(let problem):
                Section {
                    ContentUnavailableView(problem.heading, systemImage: "exclamationmark.triangle", description: Text(problem.words))
                }
            case .guideOnly:
                EmptyView()
            }
            if let egfr = Self.egfrShown(on: row, in: store.myData) {
                Section { DrawnTopic.Value(egfr: egfr, opens: row).row(nil) }
            }
            if let other = Self.otherEgfr(row, in: store.myData) {
                Section {
                    NavigationLink(other.title) { MetricDetailView(store: store, row: other.row, saved: saved) }
                }
            }
            let tiles = PlanTiles(store.plan)
            ForEach((store.myData?.tileKeys(for: row.id) ?? []).compactMap { tiles[$0] }) { tile in
                Section {
                    LabeledContent {
                        Text("\(tile.value) \(tile.unit)").font(.body.weight(.semibold)).monospacedDigit()
                    } label: {
                        Text(tile.label)
                        if let status = tile.status { Text(status.label) }
                    }
                    Text(tile.about)
                }
            }
            if let about { AboutLibraryLink(engine: store.engine, link: about) }
            if let guide { AboutLibraryLink(engine: store.engine, link: guide) }
        }
        .task(id: store.revision) { await readChart() }
        .task(id: row.metric) {
            about = try? await store.engine.aboutPage(for: row.metric)
            guide = await store.engine.guideLink(.value(row.metric))
        }
        .metricPageList(title: row.label)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { editing = Self.adding(row, in: store) } label: {
                    Label("Add Data", systemImage: "plus")
                }
                .tint(.accentColor)
                .disabled(store.unitSwitches > 0)
            }
        }
        .editingSheet($editing, store: store, saved: saved)
        .refusalAlert($lpaRefusal)
    }

    @ViewBuilder private var noDataYet: some View {
        Text("No data yet").foregroundStyle(.secondary)
        Button { editing = Self.adding(row, in: store) } label: {
            Label("Add your first value", systemImage: "plus.circle.fill")
        }
        .disabled(store.unitSwitches > 0)
    }

    private func readChart() async {
        let revision = store.revision
        chartRead = MetricRead.transition(chartRead, .asked(revision: revision))
        let chart = await store.chart(for: row.metric, series: row.series)
        // Use the state after the await so a late answer cannot replace a newer revision.
        chartRead = MetricRead.transition(chartRead, .landed(revision: revision, chart))
    }

    // Nil when no screen is available, including after an erase whose draw failed.
    static func screenHasReading(_ row: MyData.Row, in store: RecordStore) -> Bool? {
        guard let data = store.myData else { return nil }
        return live(row, in: data)?.latest != nil
    }

    static func live(_ row: MyData.Row, in store: RecordStore) -> MyData.Row? {
        store.myData.flatMap { live(row, in: $0) }
    }

    static func live(_ row: MyData.Row, in data: MyData) -> MyData.Row? {
        // A lab test with a core metric's name has its own id.
        return data.vitals.first { $0.id == row.id } ?? data.bloodTests.first { $0.id == row.id }
            ?? (data.psa.id == row.id ? data.psa : nil) ?? data.labTests?.first { $0.id == row.id }
    }

    static func egfrShown(on row: MyData.Row, in data: MyData?) -> EgfrRow? {
        guard let data, let page = data.planRows?.value?.egfrOnPage?.value, page == row.id else { return nil }
        return data.egfr?.value
    }

    static func otherEgfr(_ row: MyData.Row, in data: MyData?) -> (title: String, row: MyData.Row)? {
        guard let data, row.metric == "creatinine", row.series == nil,
              let lab = data.labTests?.first(where: { $0.series == "lab" && $0.metric == "egfr" }) else { return nil }
        return ("Lab eGFR results", lab)
    }

    nonisolated static func noChart(_ history: MetricHistory, _ words: ResolvedWords) -> String {
        history.unitsNote ?? words.history.empty
    }

    // Lab corrections are stored in the result's own unit. Lp(a) uses the sheet's choice.
    nonisolated static func correctionUnit(_ value: MetricHistory.Row, shown: MyData.Row, lpaUnit: String?) -> String {
        shown.series == nil ? lpaUnit ?? value.unit ?? shown.unit : value.unit ?? shown.unit
    }

    nonisolated static func focusAfterCorrection(of value: MetricHistory.Row, in history: MetricHistory?) -> String? {
        guard let rows = history?.rows else { return nil }
        if rows.contains(where: { $0.id == value.id && $0.isActive }) { return value.id }
        return rows.first { $0.isActive && $0.day == value.day }?.id
    }

    private func chartSection(_ chart: ChartData) -> some View {
        let latest = chart.history.rows.first(where: \.isActive)
        return Section {
            VStack(alignment: .leading, spacing: 12) {
                if chart.last != nil, let line = chart.history.singleReadingLine?.value {
                    headline(latest, unit: chart.history.unit)
                    Text(line).font(.subheadline).foregroundStyle(.secondary)
                    MedicationMarkerList(markers: chart.markers)
                } else if let newest = chart.last {
                    rangedChart(chart, newest: newest, latest: latest)
                } else {
                    headline(latest, unit: latest?.unit ?? chart.history.unit)
                    Text(Self.noChart(chart.history, phoneWords)).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 6)
        }
    }

    @ViewBuilder
    private func rangedChart(_ chart: ChartData, newest: Date, latest: MetricHistory.Row?) -> some View {
        let shown = range ?? chart.opening
        let windowStart = shown.start(ending: newest)
        let window = newest.timeIntervalSince(windowStart)
        Picker("Range", selection: Binding { shown } set: { range = $0 }) {
            ForEach(ChartRange.allCases) { Text($0.rawValue).tag($0).accessibilityLabel($0.spoken) }
        }
        .pickerStyle(.segmented)
        headline(latest, unit: chart.history.unit)
            .opacity(scrubbed == nil ? 1 : 0)
        MetricChart(chart: chart, window: window, scrolledTo: $scrolledTo, selected: $scrubbed)
            .onAppear { if scrolledTo == .distantPast { scrolledTo = windowStart } }
            .onChange(of: shown) {
                scrubbed = nil
                scrolledTo = windowStart
            }
            .onChange(of: newest) { scrolledTo = windowStart }
        MedicationMarkerList(markers: chart.markers)
    }

    private func headline(_ latest: MetricHistory.Row?, unit: String) -> some View {
        PageHeadline(headline: Headline(title: phoneWords.history.latest, parts: latest.map { [.init(number: $0.value, unit: unit)] } ?? [],
                                        span: latest.map { DayText.short($0.day) } ?? ""))
            .animation(.snappy, value: latest?.value)
    }

    @ViewBuilder
    private func unitRow(_ history: MetricHistory) -> some View {
        if let live = Self.live(row, in: store), live.switchable == true {
            Menu {
                Picker("Units for \(row.label)", selection: Binding(get: { store.units(for: row.metric) }, set: { store.switchUnits(for: live, to: $0) })) {
                    Text("Metric").tag("si")
                    Text("US").tag("conventional")
                }
            } label: {
                HStack {
                    Text(phoneWords.entry.unit).foregroundStyle(Color.primary)
                    Spacer()
                    Label(history.unit, systemImage: "chevron.up.chevron.down").labelStyle(TrailingIcon())
                }
            }
            .disabled(store.unitSwitches > 0)
        } else if let unit = store.lpaUnit(for: row) {
            Picker(phoneWords.entry.unit, selection: Binding(get: { unit }, set: { unit in
                // Call synchronously before Task so entry is held immediately on tap.
                let choosing = store.chooseLpaUnit(unit)
                Task { lpaRefusal = await choosing.value }
            })) {
                ForEach(RecordStore.lpaUnits, id: \.self) { Text($0).tag($0) }
            }
            .disabled(store.unitSwitches > 0)
        } else {
            LabeledContent(phoneWords.entry.unit, value: history.unit)
        }
    }
}

private struct TrailingIcon: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.title
            configuration.icon.font(.caption.weight(.semibold))
        }
    }
}

struct AllDataView: View {
    let store: RecordStore
    let row: MyData.Row
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    @State private var editing: MetricDetailView.Editing?
    @AccessibilityFocusState private var focused: String?
    @State private var movable: RecordStore.MoveEligible?
    @State private var moving: MovingTest?
    @State private var moveFinished: MoveTestSheet.Finished?
    @State private var moveNotice: String?
    @State private var removable: RecordStore.Removable?
    @State private var removing: SheetSave.State<RecordStore.Removal> = .editing(message: nil)
    @Environment(\.analytics) private var analytics
    @Environment(\.phoneWords) private var phoneWords

    struct MovingTest: Identifiable {
        let id: String
        let day: String
        let title: String
        let seen: RecordStore.Screen
    }

    var body: some View {
        // Wait for current history so a correction never opens on a value in the old units.
        let current = store.shownHistory(for: row.metric, series: row.series) != nil
        List {
            if let history = store.shownChart(for: row.metric, series: row.series)?.history {
                Section {
                    ForEach(history.rows) { value in
                        let open = { editing = .correct(value, MetricDetailView.live(row, in: store) ?? row, store.screen) }
                        Group {
                            if let title = Self.moveTitle(value, in: movable, revision: store.revision) {
                                HistoryRow(row: value, unit: history.unit, excluded: history.excluded,
                                           move: .init(title: title) { moving = MovingTest(id: value.id, day: value.day, title: title, seen: store.screen) },
                                           correct: open, focus: $focused)
                                    .disabled(store.unitSwitches > 0 || !current)
                            } else {
                                Group {
                                    if value.isActive {
                                        Button(action: open) {
                                            HistoryRow(row: value, unit: history.unit, excluded: history.excluded)
                                        }
                                        .tint(.primary)
                                        .disabled(store.unitSwitches > 0 || !current)
                                        .accessibilityHint("Opens a correction")
                                    } else {
                                        HistoryRow(row: value, unit: history.unit, excluded: history.excluded)
                                    }
                                }
                                .accessibilityFocused($focused, equals: value.id)
                            }
                        }
                        .swipeActions(allowsFullSwipe: false) {
                            if let removal = Self.removal(value, in: removable, revision: store.revision), !removing.busy {
                                Button(removal.words.action) { SheetSave.send(&removing, .asked(removal)) }
                                    .tint(.red)
                                    .accessibilityLabel("\(removal.words.action), \(DayText.short(value.day))")
                                Button("Correct", action: open).tint(.accentColor)
                                    .accessibilityLabel("Correct, \(DayText.short(value.day))")
                                    .disabled(store.unitSwitches > 0 || !current)
                            }
                        }
                    }
                } footer: {
                    Text(Self.footer(history.rows, movable: movable, removable: removable, revision: store.revision))
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(phoneWords.history.allTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: store.revision) {
            let history = await store.chart(for: row.metric, series: row.series)?.history
            movable = await store.moveEligible()
            removable = await store.removable(row, in: history)
        }
        .editingSheet($editing, store: store, saved: saved) { closed in
            guard case .correct(let value, _, _) = closed else { return }
            Task { focused = MetricDetailView.focusAfterCorrection(of: value, in: await store.chart(for: row.metric, series: row.series)?.history) }
        }
        .sheet(item: $moving, closeAsksOffer: true) { test in
            MoveTestSheet(store: store, day: test.day, title: test.title, seen: test.seen) { moveFinished = $0 }
                .onDisappear(perform: landMove)
        }
        .refusalAlert($moveNotice)
        .confirmationDialog(removing.held?.words.title ?? "", isPresented: Binding(get: { removing.held != nil }, set: { if !$0 { SheetSave.send(&removing, .declined) } }),
                            titleVisibility: .visible, presenting: removing.held) { removal in
            Button(removal.words.remove, role: .destructive) { remove(removal) }
            Button(removal.words.keep) {}
        } message: { Text($0.body) }
        .refusalAlert(Binding(get: { removing.message }, set: { _ in SheetSave.send(&removing, .wordsStale) }))
    }

    private func remove(_ removal: RecordStore.Removal) {
        guard SheetSave.send(&removing, .confirmed(removal)) else { return }
        Task {
            let result = saved(await store.remove(removal))
            if result == .saved() { analytics?.event(.valueRemoved) }
            SheetSave.send(&removing, .landed(result, closes: false, asks: .never))
            focused = removal.rowId
        }
    }

    static func removal(_ value: MetricHistory.Row, in removable: RecordStore.Removable?, revision: Int) -> RecordStore.Removal? {
        guard value.isActive, let removable, removable.revision == revision else { return nil }
        return removable.rows[value.id]
    }

    static func moveTitle(_ value: MetricHistory.Row, in movable: RecordStore.MoveEligible?, revision: Int) -> String? {
        guard value.isActive, let movable, movable.revision == revision, movable.ids.contains(value.id) else { return nil }
        return movable.title
    }

    static func footer(_ rows: [MetricHistory.Row], movable: RecordStore.MoveEligible?, removable: RecordStore.Removable? = nil, revision: Int) -> String {
        let remove = rows.contains { removal($0, in: removable, revision: revision) != nil } ? " Swipe left on a value to remove it." : ""
        let correct = "Tap a value to correct it. The old value stays in your record, struck through and kept as a mistake." + remove
        guard rows.contains(where: { moveTitle($0, in: movable, revision: revision) != nil }) else { return correct }
        return correct + " Tap a date to move the whole blood test to another day."
    }

    private func landMove() {
        guard let finished = moveFinished else { return }
        moveFinished = nil
        switch finished {
        case .moved(let day, let words):
            Task {
                focused = MoveTestSheet.focusAfterMove(to: day, in: await store.chart(for: row.metric, series: row.series)?.history)
                AccessibilityNotification.Announcement(words).post()
            }
        case .changed(let message):
            moveNotice = message
        }
    }
}

private extension View {
    func editingSheet(_ editing: Binding<MetricDetailView.Editing?>, store: RecordStore,
                      saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult,
                      closed: @escaping (MetricDetailView.Editing) -> Void = { _ in }) -> some View {
        sheet(item: editing, closeAsksOffer: true) { item in
            EditingSheet(store: store, editing: item, saved: saved) { editing.wrappedValue = $0 }
                .onDisappear { closed(item) }
        }
    }
}

private struct EditingSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let store: RecordStore
    let editing: MetricDetailView.Editing
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    let reopen: (MetricDetailView.Editing) -> Void

    var body: some View {
        content.partSheetDetents([.medium, .large])
    }

    @ViewBuilder
    private var content: some View {
        switch editing {
        case .add(let shown, let seen):
            MetricEntrySheet(store: store, row: shown, seen: seen, saved: saved)
        case .correct(let value, let shown, let seen) where shown.series == nil && shown.metric == MyData.bloodPressure:
            BloodPressureSheet(store: store, correcting: value, seen: seen, saved: saved)
        case .correct(let value, let shown, let seen):
            let unit = MetricDetailView.correctionUnit(value, shown: shown, lpaUnit: store.lpaUnit(for: shown) == nil ? nil : seen.lpaUnit)
            let now = store.correctionHint(for: value.id, metric: shown.metric, series: shown.series, unit: unit, on: seen)
            ValueEntrySheet(title: phoneWords.entry.correct.filled(["day": DayText.short(value.day)]), unit: unit, current: now, asksForDay: false) { number, _ in
                saved(await store.apply(shown.series == "lab" ? .labCorrect(id: value.id, value: number) : .correct(id: value.id, value: number), as: seen))
            }
            .lpaUnits(store, shown) { reopen(.correct(value, shown, seen.showing(lpaUnit: $0))) }
            .asksOtherUnit(store, shown, seen: seen) { reopen(.correct(value, $0, $1)) }
            .reads(in: store.inputRange(for: shown, in: store.lpaUnit(for: shown) == nil ? nil : unit))
        }
    }
}
