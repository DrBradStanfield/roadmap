import SwiftUI

/// One metric's page, pushed from My health (US-25 AC9, AC17), laid out as Apple
/// Health's (Brad 2026-10-23: "just copy what Apple Health have done"): "+" at
/// the top, the range picker, the latest value large with its day, a chart that
/// opens on the newest value and scrolls back, then Show All Data and Unit, then a link to the
/// library page about the metric, the same for every reader (US-77). A metric with no readings says
/// "No data yet" and offers "Add your first value" (AC4b); a failed read always offers Try again (AC4c).
/// Tapping an active value in Show All Data corrects it: a new row, the old one
/// kept and struck through as entered in error. There is no delete: the record
/// is append-only (Brad 2026-09-24). The web twin is
/// widget-src/src/components/HistoryPanel.tsx, with the correction the web's
/// matrices offer on a saved cell.
struct MetricDetailView: View {
    let store: RecordStore
    let row: MyData.Row
    /// Counts a save, for the success haptic.
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult

    /// The range picked; nil opens on the narrowest holding every value (`ChartRange.opening`).
    @State private var range: ChartRange?
    @State private var scrubbed: Date?
    /// The first day a scrolling range shows; set to end on the newest value as a range opens.
    @State private var scrolledTo = Date.distantPast
    @State private var editing: Editing?
    /// The page's read of its chart (US-58 AC4c): changed only by `MetricRead.transition`.
    @State private var chartRead: MetricRead.Read
    /// Why the Lp(a) unit menu's choice was not saved.
    @State private var lpaRefusal: String?
    /// The library page about this metric, by its key alone (US-77); nil when the library has none.
    @State private var about: LibraryLink?
    /// A guide health-core links beside this value's page (US-77 AC44): urgent care on blood pressure's.
    @State private var guide: LibraryLink?

    /// What a tap opened: the row as this page showed it and the screen it was read
    /// on, so the sheet's unit label and its save agree (Codex R2).
    enum Editing: Identifiable {
        case add(MyData.Row, RecordStore.Screen)
        case correct(MetricHistory.Row, MyData.Row, RecordStore.Screen)
        /// A correction's id is its value's alone, never its screen: choosing Lp(a)'s unit in the
        /// open sheet rewrites the item's screen, and a new id would re-present the sheet and
        /// drop what was typed (merge review R3; `testACorrectionKeepsItsSheetWhenItsScreenMoves`).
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

    /// What Add Data and the "+" open: the entry sheet for the metric as My health shows it now.
    static func adding(_ row: MyData.Row, in store: RecordStore) -> Editing {
        .add(live(row, in: store) ?? row, store.screen)
    }

    var body: some View {
        List {
            switch MetricRead.page(chartRead, revision: store.revision, problem: store.problem, kept: store.shownChart(for: row.metric, series: row.series),
                                   hasReadings: (Self.live(row, in: store) ?? row).latest != nil, screenHasReading: Self.screenHasReading(row, in: store)) {
            case .chart(let chart):
                chartSection(chart)
                Section {
                    NavigationLink("Show All Data") {
                        AllDataView(store: store, row: row, saved: saved)
                    }
                    unitRow(chart.history)
                }
            case .noDataYet:
                // No readings, or a read that came back empty (adversary R2; US-58 AC4b):
                // adding one comes first, then the guide, so the page is never blank.
                Section { noDataYet }
            case .failed(let failure):
                // Every failed read offers Try again; "Add your first value" only where the screen
                // shows no reading, so a value still in the record is never duplicated (US-58 AC4c).
                Section {
                    if failure == .noneShown {
                        noDataYet
                    } else {
                        Text(MetricRead.couldNotRead(row.label, stillInRecord: failure == .stillInRecord)).foregroundStyle(.secondary)
                    }
                    Button("Try again", systemImage: "arrow.clockwise") { Task { await readChart() } }
                }
            case .problem(let problem):
                Section {
                    ContentUnavailableView(problem.heading, systemImage: "exclamationmark.triangle", description: Text(problem.words))
                }
            case .guideOnly:
                EmptyView()
            }
            // The eGFR row's value on the page it opens, when that is not its own history: a calculated eGFR on creatinine's,
            // plain, with its day, source and the value before it (US-77 AC46, the engine's `myData.planRows.egfrOnPage`).
            if let egfr = Self.egfrShown(on: row, in: store.myData) {
                Section { MyDataView.egfrValueRow(egfr) }
            }
            // eGFR's two histories, each a link from the other's page, so a lab eGFR is always
            // reachable for correction (US-73 AC7, US-25 AC9).
            if let other = Self.otherEgfr(row, in: store.myData) {
                Section {
                    NavigationLink(other.title) { MetricDetailView(store: store, row: other.row, saved: saved) }
                }
            }
            // The plan's plain numbers on their row's page (US-73 AC9, the engine's `myData.planRows.tilePages`):
            // the value, the height it is for, and what it is.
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
        // A chart kept for this revision draws at once; the engine reads the rest off the
        // main thread, again whenever the record or its units move.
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
                .tint(.accentColor) // the brand on the page's one control (Brad 2026-10-30)
                .disabled(store.unitSwitches > 0)
            }
        }
        .editingSheet($editing, store: store, saved: saved)
        .refusalAlert($lpaRefusal)
    }

    /// "No data yet" and "Add your first value" (US-58 AC4b), for an empty metric and beside a
    /// failed read's Try again where the screen shows no reading (AC4c).
    @ViewBuilder private var noDataYet: some View {
        Text("No data yet").foregroundStyle(.secondary)
        Button { editing = Self.adding(row, in: store) } label: {
            Label("Add your first value", systemImage: "plus.circle.fill")
        }
        .disabled(store.unitSwitches > 0)
    }

    /// Asks for this revision's chart and lands the answer for that revision: a late answer
    /// for an older one changes nothing (`MetricRead.transition`).
    private func readChart() async {
        let revision = store.revision
        chartRead = MetricRead.transition(chartRead, .asked(revision: revision))
        let chart = await store.chart(for: row.metric, series: row.series)
        chartRead = MetricRead.transition(chartRead, .landed(revision: revision, chart)) // the state as it is now, after the await
    }

    /// Whether the screen last drawn holds a value for this metric; nil when none was drawn, or it
    /// predates an erase whose draw failed (S25, owner's R1 ruling).
    static func screenHasReading(_ row: MyData.Row, in store: RecordStore) -> Bool? {
        guard let data = store.myData else { return nil }
        return live(row, in: data)?.latest != nil
    }

    /// This metric's row in My health now, so a units switch shows at once; a lab test's too (US-25 AC25).
    static func live(_ row: MyData.Row, in store: RecordStore) -> MyData.Row? {
        store.myData.flatMap { live(row, in: $0) }
    }

    /// This metric's row in `data`.
    static func live(_ row: MyData.Row, in data: MyData) -> MyData.Row? {
        // By id: a lab test named like a core metric is its own row ("lab:weight").
        return data.vitals.first { $0.id == row.id } ?? data.bloodTests.first { $0.id == row.id }
            ?? (data.psa.id == row.id ? data.psa : nil) ?? data.labTests?.first { $0.id == row.id }
    }

    /// The eGFR this page shows, on the page the engine names (`planRows.egfrOnPage`); none from an engine without it.
    static func egfrShown(on row: MyData.Row, in data: MyData?) -> EgfrRow? {
        guard let data, let page = data.planRows?.value?.egfrOnPage?.value, page == row.id else { return nil }
        return data.egfr?.value
    }

    /// Creatinine's page links to the lab's printed eGFR results, when the record holds them (US-73 AC7).
    static func otherEgfr(_ row: MyData.Row, in data: MyData?) -> (title: String, row: MyData.Row)? {
        guard let data, row.metric == "creatinine", row.series == nil,
              let lab = data.labTests?.first(where: { $0.series == "lab" && $0.metric == "egfr" }) else { return nil }
        return ("Lab eGFR results", lab)
    }

    /// A chart and its range picker need two reading days; one day shows the value alone (US-77 AC47).
    static func drawsChart(_ chart: ChartData) -> Bool { Set(chart.days).count >= 2 }

    /// Under a single value: "reading" for blood pressure, "value" for every other saved number (glossary G18).
    static func oneReading(_ metric: String) -> String {
        "A trend shows once there is another \(metric == MyData.bloodPressure ? "reading" : "value")."
    }

    /// Why a page with values draws no line: units that vary between reports, as the web says it
    /// (HistoryPanel.tsx MixedUnitsNote), or no value to draw yet.
    nonisolated static func noChart(_ history: MetricHistory) -> String {
        history.unitsNote ?? "No values to draw yet."
    }

    /// The unit a correction is typed and hinted in: Lp(a)'s screen unit; a lab row's own, in
    /// which its correction is stored (US-25 AC25, review R2); else the row's.
    nonisolated static func correctionUnit(_ value: MetricHistory.Row, shown: MyData.Row, lpaUnit: String?) -> String {
        shown.series == nil ? lpaUnit ?? value.unit ?? shown.unit : value.unit ?? shown.unit
    }

    /// The row VoiceOver lands on when a correction's sheet closes (H413, US-25 AC41): the value
    /// itself while still active (nothing saved), else the active row that now holds its day.
    nonisolated static func focusAfterCorrection(of value: MetricHistory.Row, in history: MetricHistory?) -> String? {
        guard let rows = history?.rows else { return nil }
        if rows.contains(where: { $0.id == value.id && $0.isActive }) { return value.id }
        return rows.first { $0.isActive && $0.day == value.day }?.id
    }

    // MARK: Chart

    private func chartSection(_ chart: ChartData) -> some View {
        let latest = chart.history.rows.first(where: \.isActive)
        return Section {
            VStack(alignment: .leading, spacing: 12) {
                if let newest = chart.last, Self.drawsChart(chart) {
                    rangedChart(chart, newest: newest, latest: latest)
                } else if chart.last != nil {
                    // One reading day: the value, its unit and day, and when a trend shows; no empty chart or range picker
                    // (US-77 AC47). Any recorded medication change still shows.
                    headline(latest, unit: chart.history.unit)
                    Text(Self.oneReading(row.metric)).font(.subheadline).foregroundStyle(.secondary)
                    MedicationMarkerList(markers: chart.markers)
                } else {
                    headline(latest, unit: latest?.unit ?? chart.history.unit)
                    Text(Self.noChart(chart.history)).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 6)
        }
    }

    /// The range picker, the headline and the chart, for a history with values.
    @ViewBuilder
    private func rangedChart(_ chart: ChartData, newest: Date, latest: MetricHistory.Row?) -> some View {
        let shown = range ?? chart.opening
        // The window ends on the newest value, not today: a weight from months ago fills the chart.
        let windowStart = shown.start(ending: newest)
        let window = newest.timeIntervalSince(windowStart)
        Picker("Range", selection: Binding { shown } set: { range = $0 }) {
            ForEach(ChartRange.allCases) { Text($0.rawValue).tag($0).accessibilityLabel($0.spoken) }
        }
        .pickerStyle(.segmented)
        headline(latest, unit: chart.history.unit)
            .opacity(scrubbed == nil ? 1 : 0)
        MetricChart(chart: chart, window: window, scrolledTo: $scrolledTo, selected: $scrubbed)
            // Opens on the newest value; coming back from Show All Data keeps where it was scrolled.
            .onAppear { if scrolledTo == .distantPast { scrolledTo = windowStart } }
            .onChange(of: shown) {
                scrubbed = nil
                scrolledTo = windowStart
            }
            // A newer value just added: show it.
            .onChange(of: newest) { scrolledTo = windowStart }
        MedicationMarkerList(markers: chart.markers)
    }

    /// The newest value, large, with its day: Apple Health's headline.
    private func headline(_ latest: MetricHistory.Row?, unit: String) -> some View {
        PageHeadline(headline: Headline(title: "Latest", parts: latest.map { [.init(number: $0.value, unit: unit)] } ?? [],
                                        span: latest.map { DayText.short($0.day) } ?? ""))
            .animation(.snappy, value: latest?.value)
    }

    // MARK: Unit

    /// Apple Health's Unit row. A test with its own units (AC17e) switches between Metric and
    /// US, as the web's unit chip; Lp(a) picks one of its three (US-05 AC2), kept in the record
    /// so it syncs. Any other metric shows its unit.
    @ViewBuilder
    private func unitRow(_ history: MetricHistory) -> some View {
        if let live = Self.live(row, in: store), live.switchable == true {
            Menu {
                Picker("Units for \(row.label)", selection: Binding(get: { store.units(for: row.metric) }, set: { store.switchUnits(for: live, to: $0) })) {
                    Text("Metric").tag("si")
                    Text("US").tag("conventional")
                }
            } label: {
                // The choice in the accent, as every picker's (Brad 2026-10-30); the name plain.
                HStack {
                    Text("Unit").foregroundStyle(Color.primary)
                    Spacer()
                    Label(history.unit, systemImage: "chevron.up.chevron.down").labelStyle(TrailingIcon())
                }
            }
            .disabled(store.unitSwitches > 0)
        } else if let unit = store.lpaUnit(for: row) {
            Picker("Unit", selection: Binding(get: { unit }, set: { unit in
                let choosing = store.chooseLpaUnit(unit) // holds entry now, in the tap
                Task { lpaRefusal = await choosing.value }
            })) {
                ForEach(RecordStore.lpaUnits, id: \.self) { Text($0).tag($0) }
            }
            .disabled(store.unitSwitches > 0)
        } else {
            LabeledContent("Unit", value: history.unit)
        }
    }
}

/// The unit, then its menu's chevrons, in the menu's accent (Brad 2026-10-30).
private struct TrailingIcon: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.title
            configuration.icon.font(.caption.weight(.semibold))
        }
    }
}

/// Apple Health's Show All Data: every value, newest first. Tapping an active one opens its correction.
/// The date of an active blood test result the engine offers to move is a control of its own,
/// "Change this test's date", that moves the whole test to another day (US-04 AC11, MoveTestSheet).
struct AllDataView: View {  // internal for MoveTestShots
    let store: RecordStore
    let row: MyData.Row
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    @State private var editing: MetricDetailView.Editing?
    /// The row VoiceOver is on; set to the corrected row when a correction's sheet closes (H413).
    @AccessibilityFocusState private var focused: String?
    /// The rows the engine offers to move, for the revision they were read at; nil hides the action.
    @State private var movable: RecordStore.MoveEligible?
    /// The test whose move sheet is open, and how a move that closed it ended.
    @State private var moving: MovingTest?
    @State private var moveFinished: MoveTestSheet.Finished?
    /// The web's words for a move that found the test changed, shown once its sheet has closed.
    @State private var moveNotice: String?

    struct MovingTest: Identifiable {
        let id: String
        let day: String
        let title: String
        let seen: RecordStore.Screen
    }

    var body: some View {
        // The rows last read; a tap waits until they are read for the record as it is now
        // (adversary R2), so a correction never opens on an older unit's value.
        let current = store.shownHistory(for: row.metric, series: row.series) != nil
        List {
            if let history = store.shownChart(for: row.metric, series: row.series)?.history {
                Section {
                    ForEach(history.rows) { value in
                        let open = { editing = .correct(value, MetricDetailView.live(row, in: store) ?? row, store.screen) }
                        if let title = Self.moveTitle(value, in: movable, revision: store.revision) {
                            // The date moves the whole test; the value stays the correction (US-04 AC11).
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
                } footer: {
                    Text(Self.footer(history.rows, movable: movable, revision: store.revision))
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("All Recorded Data")
        .navigationBarTitleDisplayMode(.inline)
        // Joins the page beneath's read of the same revision: one engine call.
        .task(id: store.revision) {
            _ = await store.chart(for: row.metric, series: row.series)
            movable = await store.moveEligible()
        }
        .editingSheet($editing, store: store, saved: saved) { closed in
            guard case .correct(let value, _, _) = closed else { return }
            // Joins the read the save started: the corrected row is in it.
            Task { focused = MetricDetailView.focusAfterCorrection(of: value, in: await store.chart(for: row.metric, series: row.series)?.history) }
        }
        // A move saves, so its close also asks for a due backup offer (S65).
        .sheet(item: $moving, closeAsksOffer: true) { test in
            MoveTestSheet(store: store, day: test.day, title: test.title, seen: test.seen) { moveFinished = $0 }
                .onDisappear(perform: landMove)
        }
        .refusalAlert($moveNotice)
    }

    /// The date control's words when the engine offers to move this active row, for the record as it is
    /// now; nil draws a plain date.
    static func moveTitle(_ value: MetricHistory.Row, in movable: RecordStore.MoveEligible?, revision: Int) -> String? {
        guard value.isActive, let movable, movable.revision == revision, movable.ids.contains(value.id) else { return nil }
        return movable.title
    }

    /// The list's footer; it says what a date does only when one can move (owner-approved words, US-04 AC11).
    static func footer(_ rows: [MetricHistory.Row], movable: RecordStore.MoveEligible?, revision: Int) -> String {
        let correct = "Tap a value to correct it. The old value stays in your record, struck through and kept as a mistake."
        guard rows.contains(where: { moveTitle($0, in: movable, revision: revision) != nil }) else { return correct }
        return correct + " Tap a date to move the whole blood test to another day."
    }

    /// Once the move sheet has gone: VoiceOver on the result now on the new day and the web's
    /// "Moved to …" said, or the web's words for a test that changed underneath.
    private func landMove() {
        guard let finished = moveFinished else { return }
        moveFinished = nil
        switch finished {
        case .moved(let day, let words):
            // Joins the read the move started: the moved row is in it.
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
    /// Presents a new value's or a correction's sheet; a correction reopens on its new screen
    /// when Lp(a)'s unit changes in it. `closed` hears the item when its sheet goes.
    func editingSheet(_ editing: Binding<MetricDetailView.Editing?>, store: RecordStore,
                      saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult,
                      closed: @escaping (MetricDetailView.Editing) -> Void = { _ in }) -> some View {
        // A new value or a correction saves, so its close also asks for a due backup offer (S65).
        sheet(item: editing, closeAsksOffer: true) { item in
            EditingSheet(store: store, editing: item, saved: saved) { editing.wrappedValue = $0 }
                .onDisappear { closed(item) }
        }
    }
}

/// The sheet a tap opened: a new value, or a correction of one.
private struct EditingSheet: View {
    let store: RecordStore
    let editing: MetricDetailView.Editing
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    /// Reopens the correction on a new screen when Lp(a)'s unit changes in it.
    let reopen: (MetricDetailView.Editing) -> Void

    var body: some View {
        content.partSheetDetents([.medium, .large])
    }

    // The row as it was tapped: its unit is the one a typed value is read in (AC17e).
    @ViewBuilder
    private var content: some View {
        switch editing {
        case .add(let shown, let seen):
            MetricEntrySheet(store: store, row: shown, seen: seen, saved: saved)
        case .correct(let value, let shown, let seen) where shown.series == nil && shown.metric == MyData.bloodPressure:
            BloodPressureSheet(store: store, correcting: value, seen: seen, saved: saved)
        case .correct(let value, let shown, let seen):
            // The value and unit as the sheet's screen shows them: Lp(a)'s unit can change in
            // the sheet, and the hint waits for a history read in it (the page beneath reads
            // the history again when it does; adversary R2).
            let unit = MetricDetailView.correctionUnit(value, shown: shown, lpaUnit: store.lpaUnit(for: shown) == nil ? nil : seen.lpaUnit)
            let now = store.correctionHint(for: value.id, metric: shown.metric, series: shown.series, unit: unit, on: seen)
            ValueEntrySheet(title: "Correct \(DayText.short(value.day))", unit: unit, current: now, asksForDay: false) { number, _ in
                saved(await store.apply(shown.series == "lab" ? .labCorrect(id: value.id, value: number) : .correct(id: value.id, value: number), as: seen))
            }
            .lpaUnits(store, shown) { reopen(.correct(value, shown, seen.showing(lpaUnit: $0))) }
            .reads(in: store.inputRange(for: shown, in: store.lpaUnit(for: shown) == nil ? nil : unit))
        }
    }
}
