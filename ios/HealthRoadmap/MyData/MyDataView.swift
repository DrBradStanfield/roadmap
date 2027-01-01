import SwiftUI

struct MyDataView: View {
    enum Layout { case health, settings }

    /// Check the save against the screen the entry came from, even if units change.
    enum Entry: Identifiable {
        case height(RecordStore.Screen)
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
    /// Ask for a review only while a plan card is on screen.
    var planCard: (ReviewMoment.Event) -> Void = { _ in }
    /// Report sheet closure so deferred erase prompts and backup offers can show.
    /// Never ask for a backup offer after Sync. A Disconnect may have just run.
    @Environment(\.sheetClosed) var sheetClosed
    @Environment(DataEraser.self) private var eraser
    @State var pendingScreening: String?
    @State var presented = Presented()
    @State private var detail: MyData.Row?
    @State private var page: HealthPage?
    @State private var pageBuiltFor: Int?
    @State private var saves = 0
    /// Visible list above the tab bar.
    @State private var listFrame: CGRect?
    @State private var products = OpenProducts()
    @State private var medicines = MedicationPage()
    /// Pickers wait for the save so a quick change back is never lost.
    @State var picking = false
    @Environment(LiveHealth.self) private var live: LiveHealth?
    @Environment(Inbox.self) var inbox: Inbox?
    @Environment(TourGuide.self) var tour: TourGuide?
    @Environment(OpenWork.self) var open: OpenWork?
    /// The Inbox line on screen, which can lag the engine's.
    @State private var inboxLine: InboxLine?
    @State var liveDetail: LiveMetric?
    @State var libraryPage: LibraryLink?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.phoneWords) var phoneWords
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
            // A page pushed over the list, or another tab, takes it off the screen. A sheet does not.
            .onAppear {
                open?.onList = true
                open?.productOpen = { [products] in !products.open.isEmpty }
            }
            .onDisappear { open?.onList = false }
            .task { await live?.refresh() }
            .onChange(of: scenePhase) { if scenePhase == .active { live?.wake() } }
            .sheet(isPresented: showing(.sheet(.sync)), onDismiss: { gone(asksOffer: false) }) { SyncView(sync: sync) }
            // Sheets attached to a section header inherit its font, colour and icon-only labels.
            .sheet(isPresented: showing(.sheet(.labs)), onDismiss: { gone(asksOffer: true) }) { LabUploadSheet(engine: engine, store: store) }
            .sheet(isPresented: showing(.addingTest), onDismiss: {
                var picked: Entry?
                if case .handingOff(let pick) = presented.up { picked = Self.entry(for: pick, now: store.screen, data: store.myData) }
                send(.handedOff(picked))
                if picked == nil { sheetClosed(asksOffer: true) }
            }) {
                if let data = store.myData { AddBloodTestSheet(engine: engine, data: data) { send(.picked(PickedTest(pick: $0, seen: store.screen))) } }
            }
            .sheet(isPresented: showing(.sheet(.settings)), onDismiss: {
                // Hand off unseen erase messages before checking the record.
                eraser.settingsClosed()
                gone(asksOffer: true)
            }) {
                NavigationStack { MyDataView(engine: engine, store: store, sync: sync, layout: .settings) }
            }
            .sheet(item: screeningShown, onDismiss: { gone(asksOffer: true) }) { shown in
                ScreeningSheet(store: store, screeningId: shown.id, tests: .history(store: store, saved: saved), saved: saved,
                               suggestions: currentPage.screenings[shown.id] ?? [], openPSA: { if let psa = store.myData?.psa { open(psa) } })
                    .partSheetDetents([.large])
                    .presentationDragIndicator(.visible)
            }
            .sheet(item: shown(.supplement) { if case .supplement(let row) = $0 { row } else { nil } }, onDismiss: { gone(asksOffer: true) }) { row in
                if let supplements = store.myData?.supplements {
                    SupplementSheet(row: supplements.active.first { $0.key == row.key } ?? row, units: supplements.units, engine: store.engine) { edit in saved(await store.apply(.form(edit))) }
                        .partSheetDetents([.medium, .large])
                } else {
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
                MedicineSheet(row: row, engine: store.engine) { edit in saved(await store.apply(.form(edit))) }
                    .partSheetDetents([.large])
            }
            .sheet(item: shown(.questionCard) { if case .questionCard(let card) = $0 { card } else { nil } }, onDismiss: { send(.gone) }) { card in
                NavigationStack { QuestionCardSheet(card: card, engine: store.engine) }
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            }
            .sheet(item: shown(.inboxReview) { if case .inboxReview(let review) = $0 { review } else { nil } }, onDismiss: { gone(asksOffer: true) }) {
                LabUploadSheet(engine: engine, store: store, review: $0)
            }
            .onChange(of: inbox?.review?.id) { inboxReviewChanged() }
            .animation(.spring(duration: 0.35, bounce: 0.2), value: store.myData?.profile.alcohol?.value)
    }

    private var settings: some View {
        editing(settingsList(store.myData))
            .navigationTitle("Settings")
            .doneToolbar(dismiss)
            .task(id: inboxQuestion) {
                guard let inboxQuestion, await InboxLineHold.still(while: { inbox?.busy == true || !presented.idle }) else { return }
                send(.show(.inboxQuestion(inboxQuestion)))
            }
    }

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
            .sheet(item: inboxQuestionShown, onDismiss: { gone(asksOffer: true) }) { consent in
                if let inbox { InboxCard(inbox: inbox, consent: consent) { send(.closed(.inboxQuestion)) } }
            }
            // Withdrawn without an answer, as when the cloud closes.
            .onChange(of: inboxQuestion) { if inboxQuestion == nil { send(.closed(.inboxQuestion)) } }
            .refusalAlert(refusalShown)
            .sensoryFeedback(.success, trigger: saves)
    }

    private var currentPage: HealthPage {
        if let page, pageBuiltFor == Self.pageKey(store) { return page }
        return HealthPage(store)
    }

    /// Rebuild on a new day or storefront, even if the record is unchanged.
    static func pageKey(_ store: RecordStore) -> Int { store.draws }

    private func healthList(_ data: MyData, proxy: ScrollViewProxy) -> some View {
        let page = currentPage
        return List {
            top(page, proxy: proxy)
            if let inbox, let inboxLine { InboxNotice(line: inboxLine, busy: inbox.busy) { command in Task { await inbox.run(command) } } }
            planNotice
            topicSection(.weight, page, rows: { weightRows(page) }, after: {
                MedicationsSection(rows: data.medicineRows("weight")) { send(.show(.medicine($0))) }
            })
            liveTopic(.sleep, page)
            liveTopic(.fitness, page, bands: data.vo2Bands?.value.map { [.vo2Max: $0] } ?? [:])
            topicSection(.bloodPressure, page, rows: { pressureRows(page) })
            topicSection(.cholesterol, page, rows: { cholesterolRows(page) }, after: {
                MedicationsSection(rows: data.medicineRows("cholesterol")) { send(.show(.medicine($0))) }
                ProviderMedicineSection(page: medicines)
            })
            if page.showsScreening {
                topicSection(.screening, page, rows: {
                    ScreeningsSection(data: data, grouped: page.screenings, pendingScreening: $pendingScreening) { send(.show(.screening($0))) }
                })
            }
            if !page[.skin].isEmpty { topicSection(.skin, page) }
            topicSection(.bloodTests, page, rows: { bloodTestRows(page) })
            let parts = SupplementParts(data.supplements.layout?.value)
            let list = data.supplements.list?.value
            supplementsTopic(page, parts: parts, listed: list != nil) {
                if let list {
                    SuggestedSupplementsSection(store: store, supplements: data.supplements, list: list, add: parts.add, saved: saved, show: { send(.show($0)) },
                                                products: products)
                } else {
                    SupplementsSection(store: store, supplements: data.supplements, heading: parts.takingHeading, add: parts.add,
                                       saved: saved, show: { send(.show($0)) })
                }
            }
            if !page[.other].isEmpty { topicSection(.other, page) }
            if let documents = data.documents?.value { DocumentSections(store: store, documents: documents) }
            BandNote {
                Text(PlanText.disclaimer)
                if let fda = list?.fdaLine { Text(fda).accessibilityIdentifier("disclaimer.fda") }
            }
            .padding(.top, 8)
        }
        .listStyle(.plain)
        // iOS cancels this task when the list goes, so the work must not be the task's own.
        .refreshable { await Task { await open?.refresh() }.value }
        .listSectionSpacing(0)
        .environment(\.defaultMinListRowHeight, 0)
        .scrollContentBackground(.hidden)
        .background(Color(.systemGroupedBackground))
        .contentMargins(.top, 0, for: .scrollContent)
        .modifier(FootRoom(products: products))
        // The overlay respects the safe area. The list extends under the tab bar
        // and its inset does not give the bar height.
        .overlay {
            Color.clear.allowsHitTesting(false)
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { listFrame = $0 }
                .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: { products.bounds.top = $0 }
                .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY + $0.safeAreaInsets.bottom } action: { products.bounds.foot = $0 }
        }
        .overlay(alignment: .bottom) {
            FloatingClose(products: products, list: data.supplements.list?.value) { key in
                withAnimation(.opening) {
                    products.set(key, open: false)
                    proxy.scrollTo(key, anchor: .top)
                }
            }
        }
        .environment(\.listVisibleFrame, presented.sheetUp ? .zero : listFrame)
        .task(id: Self.pageKey(store)) {
            let key = Self.pageKey(store)
            _ = await store.chart(for: HealthPage.whtrSummary, series: "whtr")
            guard !Task.isCancelled, key == Self.pageKey(store) else { return }
            self.page = HealthPage(store)
            pageBuiltFor = key
        }
        .modifier(InboxLineHold(inbox: inbox, shown: $inboxLine, question: inboxQuestion, presenting: { !presented.idle }) { send(.show(.inboxQuestion($0))) })
        // The window gives no change notification when a sheet closes.
        .tourList(proxy: proxy, targets: Self.tourTargets(page), covered: presented.sheetUp) { send(.show(.sheet(.labs))) }
    }

    static let firstRow = "tour.firstRow"

    /// Tip 1's row: the first with a number to talk about, else the first drawn.
    static func snapshotRow(_ page: HealthPage) -> String? {
        let rows = [page.waist, page.weight, page.hba1c].compactMap { $0 }
        guard let row = rows.first(where: { $0.latest != nil }) ?? rows.first else { return nil }
        return row.id == page.waist?.id ? firstRow : row.id
    }

    static func tourTargets(_ page: HealthPage) -> [TourStep: TourTarget] {
        var targets: [TourStep: TourTarget] = [.bloodTests: TourTarget(id: HealthTopic.bloodTests.anchor, atTop: true)]
        if let row = snapshotRow(page) { targets[.snapshot] = TourTarget(id: row, atTop: false) }
        if let card = page.firstWeightCard { targets[.foundation] = TourTarget(id: card, atTop: false) }
        return targets
    }

    /// Disabled while a unit switch is in flight so sheets do not open with stale units.
    func metric(_ page: MyData.Row, label: ValueRow) -> some View {
        Button { open(page) } label: { label }
            .buttonStyle(CardRowStyle())
            .disabled(store.unitSwitches > 0)
    }

    static func valueRow(_ row: MyData.Row, tint: Color, card: Bool = false, column: ValueRow.Column? = nil) -> ValueRow {
        ValueRow(label: row.label, value: row.latest?.value, unit: row.unit, day: row.latest?.day,
                 target: row.target, previous: row.previous, trend: row.trend ?? [], tint: tint, card: card, column: column)
    }

    private func open(_ row: MyData.Row) {
        detail = row
    }

    struct PickedTest {
        let pick: AddBloodTestSheet.Pick
        let seen: RecordStore.Screen
    }

    /// Keep the row and screen from the same moment so the unit and save check agree.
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

    /// Route edits through `RecordStore.apply` so the engine decides what is saved.
    func binding<Value: Equatable>(_ shown: Value, _ edit: @escaping (Value) -> RecordEdit) -> Binding<Value> {
        Binding(get: { shown }, set: { picked in
            guard picked != shown else { return }
            picking = true
            // Taken with the tap, so no change of engine starts before the save asks for its own.
            let ticket = engine.gate.admit()
            Task {
                await engine.gate.carry(ticket) {
                    if case .refused(let message, _) = saved(await store.apply(edit(picked))) { send(.refused(message)) }
                }
                picking = false
            }
        })
    }

    @discardableResult
    private func saved(_ result: RecordStore.ApplyResult) -> RecordStore.ApplyResult {
        if result == .saved() { saves += 1 }
        return result
    }

    /// Never log which blood test or value was added.
    private func addedTest(_ result: RecordStore.ApplyResult) -> RecordStore.ApplyResult {
        if result == .saved() { analytics?.event(.bloodTestAdded) }
        return saved(result)
    }
}
