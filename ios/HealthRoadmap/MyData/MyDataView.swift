import SwiftUI

/// The My health tab (US-73; was My data and My plan, US-25 AC5, AC17): one page by topic,
/// weight first, each topic's values then its plan cards, as the engine places them; the
/// view draws only `HealthPage`, built once per record change. About you, reminders, Apple Health and the record sit in a settings sheet behind the person button
/// (`Layout.settings`). Every change goes through `RecordStore.apply`, so the engine's rules
/// decide what is saved. The web twins are StartingInfoVitals.tsx and BloodTestTimeline.tsx.
///
/// No title bar (Brad 2026-10-22): the person button, lab upload and Sync sit on the title line.
/// A tap on a value opens its page in the tab's navigation stack (MetricDetailView).
struct MyDataView: View {
    /// The tab itself, or the settings sheet behind its person button.
    enum Layout { case health, settings }

    /// Which value the entry sheet is for, with the screen it was read on: the sheet's save is checked
    /// against that, whatever lands before it appears (Codex R2).
    enum Entry: Identifiable {
        case height(RecordStore.Screen)
        /// A value for a test picked in "Add blood test" (US-73 AC8): one the record lists, or one by name.
        case test(MyData.Row, RecordStore.Screen)
        case named(String, units: [String], RecordStore.Screen)

        var id: String {
            switch self {
            case .height: "height"
            case .test(let row, _): "test.\(row.id)"
            case .named(let name, _, _): "named.\(name)"
            }
        }
    }

    let engine: HealthEngine
    let store: RecordStore
    let sync: CloudSync
    var layout: Layout = .health
    /// A plan card came on screen or left it: the review prompt asks only while one is on screen (US-25 AC10, AC77).
    var planCard: (ReviewMoment.Event) -> Void = { _ in }
    /// RootView's action for a closed sheet (SheetClosed.swift): an erase from elsewhere that waited
    /// for it raises the questions (S65), and a backup offer its saves made due can show (US-57 AC8),
    /// never right after Sync, where a Disconnect may just have run.
    @Environment(\.sheetClosed) var sheetClosed
    /// Settings' close hands any unseen erase words to RootView before the record is looked at.
    @Environment(DataEraser.self) private var eraser
    /// The sheet or alert up, if any (MyDataView+Presented.swift).
    @State var presented = Presented()
    /// The metric whose page is pushed.
    @State private var detail: MyData.Row?
    /// The page as last built, and the screen it was built for (`currentPage`).
    @State private var page: HealthPage?
    @State private var pageBuiltFor: Int?
    @State private var saves = 0
    /// Where the list stops showing above the tab bar, for a supplement card's floating Close (US-80 AC20).
    @State private var listBottom: CGFloat?
    @State private var medicines = MedicationPage()
    /// A picker's edit is landing: the pickers wait, so a quick change back is never lost.
    @State var picking = false
    /// US-56: Apple Health's sleep and fitness metrics, read live; the one whose page is pushed.
    @Environment(LiveHealth.self) private var live: LiveHealth?
    @State var liveDetail: LiveMetric?
    /// The library page pushed from a plan card's foot (the missing-waist card's About row).
    @State var libraryPage: LibraryLink?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.analytics) var analytics
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) var typeSize

    var body: some View {
        switch layout {
        case .health: health
        case .settings: settings
        }
    }

    private var health: some View {
        // The tab's NavigationStack is RootView's; this screen hides its bar.
        ScrollViewReader { proxy in
            editing(content { healthList($0, proxy: proxy) })
        }
            .modifier(MedicationPresentation(page: medicines))
            .toolbar(.hidden, for: .navigationBar)
            .solidStatusBar()
            .navigationDestination(item: $detail) { row in
                MetricDetailView(store: store, row: row, saved: saved)
            }
            .navigationDestination(item: $libraryPage) { LibraryPageView(engine: engine, id: $0.id) }
            .navigationDestination(item: $liveDetail) { metric in
                if let live { LiveHealthPage(live: live, metric: metric, bands: metric == .vo2Max ? store.myData?.vo2Bands?.value : nil) }
            }
            // Read from Health each time My health shows and on return to the app; nothing is kept (US-56 AC2).
            .task { await live?.refresh() }
            .onChange(of: scenePhase) { if scenePhase == .active { live?.wake() } }
            .sheet(isPresented: showing(.sheet(.sync)), onDismiss: { gone(asksOffer: false) }) { SyncView(sync: sync) }
            // Here, not on the header's "+": a sheet declared in a section header took
            // its grey text, large font and icon-only labels (seen 2026-10-22).
            .sheet(isPresented: showing(.sheet(.labs)), onDismiss: { gone(asksOffer: true) }) { LabUploadSheet(engine: engine, store: store) }
            .sheet(isPresented: showing(.addingTest), onDismiss: {
                var picked: Entry?
                if case .handingOff(let pick) = presented.up { picked = Self.entry(for: pick, now: store.screen, data: store.myData) }
                send(.handedOff(picked))
                // A pick opens its entry sheet, whose own close reports.
                if picked == nil { sheetClosed(asksOffer: true) }
            }) {
                if let data = store.myData { AddBloodTestSheet(engine: engine, data: data) { send(.picked(PickedTest(pick: $0, seen: store.screen))) } }
            }
            // Settings' own saves wait for it to close before the backup offer (US-57 AC8).
            .sheet(isPresented: showing(.sheet(.settings)), onDismiss: {
                eraser.settingsClosed()
                gone(asksOffer: true)
            }) {
                NavigationStack { MyDataView(engine: engine, store: store, sync: sync, layout: .settings) }
            }
            // The sheets a row of the list opens, held here off the list (US-73 AC17). Those that save ask, on their
            // close, for a due backup offer (S65); a question card only reads.
            .sheet(item: screeningShown, onDismiss: { gone(asksOffer: true) }) { shown in
                ScreeningSheet(store: store, screeningId: shown.id, tests: .history(store: store, saved: saved), saved: saved,
                               suggestions: currentPage.screenings[shown.id] ?? [], openPSA: { if let psa = store.myData?.psa { open(psa) } })
                    .partSheetDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .sheet(item: shown(.supplement) { if case .supplement(let row) = $0 { row } else { nil } }, onDismiss: { gone(asksOffer: true) }) { row in
                if let supplements = store.myData?.supplements {
                    SupplementSheet(row: row, units: supplements.units, engine: store.engine) { edit in saved(await store.apply(.form(edit))) }
                        .partSheetDetents([.medium, .large])
                } else {
                    // The record no longer draws: the sheet closes rather than stay up empty.
                    Color.clear.onAppear { send(.closed(.supplement)) }
                }
            }
            .sheet(isPresented: showing(.sheet(.addSupplement)), onDismiss: { gone(asksOffer: true) }) {
                if let supplements = store.myData?.supplements {
                    AddSupplementSheet(choices: supplements.choices, taken: supplements.takenNames ?? [], engine: store.engine) { edit in saved(await store.apply(.form(edit))) }
                } else {
                    Color.clear.onAppear { send(.closed(.sheet(.addSupplement))) }
                }
            }
            .sheet(item: shown(.medicine) { if case .medicine(let row) = $0 { row } else { nil } }, onDismiss: { gone(asksOffer: true) }) { row in
                MedicineSheet(row: row) { edit in saved(await store.apply(.form(edit))) }
                    .partSheetDetents([.medium, .large])
            }
            .sheet(item: shown(.questionCard) { if case .questionCard(let card) = $0 { card } else { nil } }, onDismiss: { send(.gone) }) { card in
                NavigationStack { QuestionCardSheet(card: card, engine: store.engine) }
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            }
            .animation(.spring(duration: 0.35, bounce: 0.2), value: store.myData?.profile.alcohol?.value)
    }

    private var settings: some View {
        editing(settingsList(store.myData))
            .navigationTitle("Settings")
            .doneToolbar(dismiss)
    }

    /// The record's list, or why it cannot be shown with Settings and Sync still in reach (lead H114).
    @ViewBuilder
    private func content(@ViewBuilder _ list: (MyData) -> some View) -> some View {
        if let data = store.myData {
            list(data)
        } else if let text = UndrawnRecord.text(hold: store.hold, problem: store.problem) {
            undrawnPage(text)
        }
    }

    private func editing(_ view: some View) -> some View {
        view
            .sheet(item: entryShown, onDismiss: { gone(asksOffer: true) }) { entry in
                sheet(for: entry)
                    .partSheetDetents([.medium, .large])
            }
            .refusalAlert(refusalShown)
            .sensoryFeedback(.success, trigger: saves)
    }

    // MARK: My health

    /// The page for this screen: built once per draw, when its series have been read; until
    /// then, from what the store shows now.
    private var currentPage: HealthPage {
        if let page, pageBuiltFor == Self.pageKey(store) { return page }
        return HealthPage(store)
    }

    /// What the page is built for: the screen drawn, so a redraw at a new day or for another
    /// storefront builds it again. The worked-out series it reads are kept per screen drawn too
    /// (`RecordStore.chart`); until they are read again the page draws the last ones, a frame's
    /// stale day or source at most, with the new plan's own eGFR value (review round 3).
    static func pageKey(_ store: RecordStore) -> Int { store.draws }

    private func healthList(_ data: MyData, proxy: ScrollViewProxy) -> some View {
        let page = currentPage
        return List {
            top(page, proxy: proxy)
            planNotice
            topicSection(.weight, page, rows: { weightRows(page) }, after: {
                MedicationsSection(rows: data.medicineRows("weight")) { send(.show(.medicine($0))) }
            })
            liveTopic(.sleep, page)
            liveTopic(.fitness, page, bands: data.vo2Bands?.value.map { [.vo2Max: $0] } ?? [:])
            topicSection(.bloodPressure, page, rows: {
                if let pressure = page.pressure {
                    Section { metric(pressure, card: pressure.latest != nil) }
                        .listSectionSpacing(.compact)
                }
                if let creatinine = page.creatinine {
                    Section {
                        metric(creatinine, column: page.pressureColumn)
                        if let egfr = page.egfr { egfrRow(egfr, column: page.pressureColumn) }
                    }
                    .listSectionSpacing(.compact)
                }
            })
            topicSection(.cholesterol, page, rows: { cholesterolRows(page) }, after: {
                MedicationsSection(rows: data.medicineRows("cholesterol")) { send(.show(.medicine($0))) }
                ProviderMedicineSection(page: medicines)
            })
            if page.showsScreening {
                topicSection(.screening, page, rows: {
                    ScreeningsSection(data: data, grouped: page.screenings) { send(.show(.screening($0))) }
                })
            }
            if !page[.skin].isEmpty { topicSection(.skin, page) }
            topicSection(.bloodTests, page, rows: { bloodTestRows(page) })
            let parts = SupplementParts(data.supplements.layout?.value)
            let list = data.supplements.list?.value
            supplementsTopic(page, parts: parts, listed: list != nil) {
                if let list {
                    SuggestedSupplementsSection(store: store, supplements: data.supplements, list: list, add: parts.add, saved: saved, show: { send(.show($0)) },
                                                reveal: { key in withAnimation { proxy.scrollTo(key, anchor: .top) } })
                } else {
                    SupplementsSection(store: store, supplements: data.supplements, heading: parts.takingHeading, add: parts.add,
                                       saved: saved, show: { send(.show($0)) })
                }
            }
            if !page[.other].isEmpty { topicSection(.other, page) }
            if let documents = data.documents?.value { DocumentSections(store: store, documents: documents) }
            Section {
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    Text(PlanText.disclaimer)
                    // US-80 G1: the FDA line, the engine's words, for a US adult only (the engine sends it or not).
                    if let fda = list?.fdaLine { Text(fda).accessibilityIdentifier("disclaimer.fda") }
                }
            }
        }
        .listStyle(.insetGrouped)
        // The title where a large title sits, not under the list's top margin (Brad, round 7).
        .contentMargins(.top, 0, for: .scrollContent)
        .contentMargins(.bottom, 12, for: .scrollContent) // The footer clears the floating tab bar (US-73).
        // Where the list stops showing: the foot of an overlay, which keeps to the safe area, so the tab bar's top. The
        // list's own frame runs under the bar, and its safe-area inset there is not the bar's height (US-80 AC20).
        .overlay { Color.clear.allowsHitTesting(false).onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { listBottom = $0 } }
        .environment(\.listVisibleBottom, listBottom)
        // The worked-out rows read their engine series once per screen drawn (US-73 AC7), then
        // the page is built from them.
        .task(id: Self.pageKey(store)) {
            let key = Self.pageKey(store)
            _ = await store.chart(for: HealthPage.whtrSummary, series: "whtr")
            guard !Task.isCancelled, key == Self.pageKey(store) else { return }
            self.page = HealthPage(store)
            pageBuiltFor = key
        }
        // The tour sees this list: each due tip's anchor is brought into view and its tip
        // shows once the list is at rest (US-57 AC2). A sheet or alert up holds it.
        .tourList(proxy: proxy, targets: Self.tourTargets(page), covered: presented.sheetUp) { send(.show(.sheet(.labs))) }
    }

    // `presented.sheetUp`: one of this screen's sheets or its alert is up. Whether anything at all is
    // presented the tour reads from the window (`TourGuide.presenting`); this list only makes a closing
    // sheet here a moment to look again, as the window reports no change (review R2).

    /// The scroll id of Weight & diabetes' first row, tour tip 1's anchor.
    static let firstRow = "tour.firstRow"

    /// Each tip's anchor this page draws, by scroll id: the first row, the first Weight &
    /// diabetes card, the Blood tests heading. A step with none passes (review R4).
    static func tourTargets(_ page: HealthPage) -> [TourStep: TourTarget] {
        var targets: [TourStep: TourTarget] = [.bloodTests: TourTarget(id: HealthTopic.bloodTests.anchor, atTop: true)]
        if page.waist != nil { targets[.snapshot] = TourTarget(id: firstRow, atTop: false) }
        if let card = page.firstWeightCard { targets[.foundation] = TourTarget(id: card, atTop: false) }
        return targets
    }

    // MARK: Rows

    /// `column`: the section's widest reading, which sets every row's value column.
    func metric(_ row: MyData.Row, card: Bool = false, column: ValueRow.Column? = nil) -> some View {
        metric(row, label: Self.valueRow(row, tint: MetricChart.colors(for: row.metric)[0], card: card, column: column))
    }

    /// A row drawn as `label` that opens `page`'s page. A unit switch still landing would open a
    /// sheet on the old choices (AC17e), so it waits.
    func metric(_ page: MyData.Row, label: ValueRow) -> some View {
        Button { open(page) } label: { label }
            .tint(.primary)
            .disabled(store.unitSwitches > 0)
    }

    /// The engine's row as a `ValueRow`: its value, previous value and trend, plain (US-77); a lab test's printed range.
    static func valueRow(_ row: MyData.Row, tint: Color, card: Bool = false, column: ValueRow.Column? = nil) -> ValueRow {
        ValueRow(label: row.label, value: row.latest?.value, unit: row.unit, day: row.latest?.day,
                 target: row.target, previous: row.previous, trend: row.trend ?? [], tint: tint, card: card, column: column)
    }

    /// Every value opens its page (US-25 AC9, US-58 AC4b): every metric has a guide, and a page
    /// with no readings says "No data yet" and offers "Add your first value".
    private func open(_ row: MyData.Row) {
        detail = row
    }

    /// Some of a topic's question cards, nothing when there are none; a tap opens its card's sheet.
    @ViewBuilder
    func questionCards(_ cards: [QuestionCard], _ topic: HealthTopic) -> some View {
        if !cards.isEmpty {
            QuestionCardButton(cards: cards, tint: topic.style.tint) { send(.show(.questionCard($0))) }
        }
    }

    // MARK: Entry

    /// A pick in Add blood test with the screen it was made on (Codex R2).
    struct PickedTest {
        let pick: AddBloodTestSheet.Pick
        let seen: RecordStore.Screen
    }

    /// The entry a pick opens once its sheet has gone: a row and the screen it was read on, of
    /// one moment. When the units moved since the pick, the row as it reads now, on the screen
    /// now, so the sheet's unit and the check on its save agree (Codex R2).
    static func entry(for picked: PickedTest, now: RecordStore.Screen, data: MyData?) -> Entry? {
        switch picked.pick {
        case .row(let row) where picked.seen == now: .test(row, now)
        case .row(let row): data.flatMap { MetricDetailView.live(row, in: $0) }.map { .test($0, now) }
        case .named(let name, let units): .named(name, units: units, now)
        }
    }

    @ViewBuilder
    private func sheet(for entry: Entry) -> some View {
        switch entry {
        case .test(let row, let seen):
            MetricEntrySheet(store: store, row: row, seen: seen, saved: addedTest)
        case .named(let name, let units, let seen):
            NamedTestEntry(store: store, name: name, units: units, seen: seen, saved: addedTest)
        case .height(let seen) where seen.units == "conventional":
            FeetInchesSheet(current: store.myData?.profile.feetInches, currentText: store.myData?.profile.heightText) { height in
                saved(await store.apply(.feetInches(feet: height.feet, inches: height.inches), as: seen))
            }
        case .height(let seen):
            let profile = store.myData?.profile
            ValueEntrySheet(title: "Height", unit: profile?.heightUnit ?? "", current: profile?.height, asksForDay: false) { value, _ in
                saved(await store.apply(.profile(height: value), as: seen))
            }
            .reads(in: store.inputRange(for: "height", in: seen.units))
        }
    }

    /// A picker's binding: it shows the record's value and saves a change through the engine.
    func binding<Value: Equatable>(_ shown: Value, _ edit: @escaping (Value) -> RecordEdit) -> Binding<Value> {
        Binding(get: { shown }, set: { picked in
            guard picked != shown else { return }
            picking = true
            Task {
                if case .refused(let message, _) = saved(await store.apply(edit(picked))) { send(.refused(message)) }
                picking = false
            }
        })
    }

    @discardableResult
    private func saved(_ result: RecordStore.ApplyResult) -> RecordStore.ApplyResult {
        if result == .saved() { saves += 1 }
        return result
    }

    /// A save from the Add blood test sheet: US-73's usage signal, never which test or value.
    private func addedTest(_ result: RecordStore.ApplyResult) -> RecordStore.ApplyResult {
        if result == .saved() { analytics?.event(.bloodTestAdded) }
        return saved(result)
    }
}
