import SwiftUI

extension MyDataView {
    func heading(_ topic: HealthTopic, _ page: HealthPage) -> some View {
        TopicHeading(page.title(topic), anchor: topic.anchor, tourTip: topic == .bloodTests) {
            if let event = topic.uploadLabsEvent {
                Button {
                    analytics?.event(event)
                    send(.show(.sheet(.labs)))
                } label: {
                    Text(uploadLabsLabel).frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityHint("Upload a lab report or clinic letter")
            }
        }
    }

    func topicSection(_ topic: HealthTopic, _ page: HealthPage, live: Bool = false,
                      @ViewBuilder rows: () -> some View = { EmptyView() },
                      @ViewBuilder after: () -> some View = { EmptyView() }) -> some View {
        let questions = page.questions[topic] ?? HealthPage.Questions()
        let cards = page[topic].cards
        let above = PlanCard.rows(Array(cards.prefix(questions.cardsAbove)))
        let below = PlanCard.rows(Array(cards.dropFirst(questions.cardsAbove)))
        let label = page.labelsSuggestions(topic, live: live) ? PlanCardWords.suggestions : nil
        return Section {
            heading(topic, page)
            rows()
            readingRows(questions.underRows)
            planRows(above, page: page, label: label)
            readingRows(questions.amongCards)
            planRows(below, page: page, label: above.isEmpty ? label : nil)
            after()
            readingRows(questions.last)
        }
    }

    func liveTopic(_ topic: HealthTopic, _ page: HealthPage, bands: [LiveMetric: Vo2MaxBands] = [:]) -> some View {
        LiveCardsSection(metrics: topic.liveMetrics, bands: bands, keepsReconnect: topic == .fitness, hasCards: !page[topic].isEmpty,
                         open: { liveDetail = $0 }) { live in
            topicSection(topic, page, live: live != nil, rows: { live })
        }
    }

    private func readingRows(_ cards: [QuestionCard]) -> some View {
        ForEach(cards) { card in
            Button { send(.show(.questionCard(card))) } label: { ReadingRowLabel(text: card.label) }
                .accessibilityHint("Opens a short guide")
        }
    }

    @ViewBuilder
    var planNotice: some View {
        switch store.plan {
        case .needsDetails:
            Section {
                Label("Your record needs a few details", systemImage: "person.text.rectangle").font(.headline)
                Text(PlanText.needsDetails).foregroundStyle(.secondary)
                Button("Add your details") { send(.show(.sheet(.settings))) }
            }
        case .failed(let reason):
            Section {
                Label("Some of My health could not be shown", systemImage: "exclamationmark.triangle").font(.headline)
                Text(reason).foregroundStyle(.secondary)
            }
        case .planned, nil:
            EmptyView()
        }
    }

    func planRows(_ rows: [PlanRow], page: HealthPage, label: String?) -> some View {
        ForEach(rows) { row in
            let view = PlanRowView(row: row, label: row.id == rows.first?.id ? label : nil, askAboutAlcohol: alcoholQuestion, footer: foot(for: row))
                .onAppear { planCard(.cardAppeared(row.id)) }
                .onDisappear { planCard(.cardDisappeared(row.id)) }
            // Keep listRow* modifiers outside tourTip so the popover cannot hide them.
            Group { if row.id == page.firstWeightCard { view.tourTip(FoundationTip()) } else { view } }
                .paddedRow()
        }
    }

    private func foot(for row: PlanRow) -> AnyView? {
        guard row.suggestion.id == Suggestion.measureWaist else { return nil }
        return AnyView(MeasureWaistLink(engine: engine) { libraryPage = $0 })
    }

    @ViewBuilder
    func weightRows(_ page: HealthPage) -> some View {
        Group {
            if let ratio = page.whtr, let waist = page.waist {
                metric(waist, label: ValueRow(label: ratio.history.label, value: ratio.latest.value, unit: "", day: ratio.latest.day,
                                              previous: ratio.previous, trend: ratio.trend, tint: MetricChart.colors(for: "waist")[0], column: page.weightColumn))
            } else if let waist = page.waist {
                metric(waist, column: page.weightColumn)
            }
        }
        .tourTip(SnapshotTip())
        .id(Self.firstRow)
        if let weight = page.weight {
            metric(weight, label: ValueRow(label: weight.label, value: weight.latest?.value, unit: weight.unit, day: weight.latest?.day,
                                           target: page.weightTarget, previous: weight.previous, trend: weight.trend ?? [], tint: MetricChart.colors(for: weight.metric)[0], column: page.weightColumn))
        }
        if let hba1c = page.hba1c { metric(hba1c, column: page.weightColumn) }
    }

    func cholesterolRows(_ page: HealthPage) -> some View {
        ForEach(page.lipids) { lipid in
            switch lipid {
            case .row(let row):
                metric(row, column: page.lipidColumn)
            case .nonHdl(let tile, let total):
                metric(total, label: ValueRow(label: tile.label, value: tile.value, unit: tile.unit, day: total.latest?.day,
                                              tint: MetricChart.colors(for: "total_cholesterol")[0], column: page.lipidColumn))
            }
        }
    }

    @ViewBuilder
    func bloodTestRows(_ page: HealthPage) -> some View {
        ForEach(page.bloodTests) { row in
            metric(row, column: page.bloodColumn)
            if row.metric == "creatinine", let egfr = page.egfr { egfrRow(egfr, column: page.bloodColumn) }
        }
        ForEach(page.labs) { lab in
            metric(lab, label: Self.valueRow(lab, tint: MetricChart.labTint, column: page.bloodColumn))
        }
        Button { send(.show(.addingTest(nil))) } label: { Label("Add blood test", systemImage: "plus.circle.fill") }
    }

    func egfrRow(_ egfr: (data: EgfrRow, page: MyData.Row), column: ValueRow.Column) -> some View {
        metric(egfr.page, label: Self.egfrValueRow(egfr.data, column: column))
    }

    static func egfrValueRow(_ egfr: EgfrRow, column: ValueRow.Column? = nil) -> ValueRow {
        ValueRow(label: "eGFR", value: egfr.value, unit: egfr.unit, day: egfr.day, target: egfr.source == "lab" ? "Lab result" : "Calculated",
                 previous: egfr.previous, trend: egfr.trend, tint: MetricChart.colors(for: "creatinine")[0], column: column)
    }

    private var alcoholQuestion: AlcoholQuestion {
        AlcoholQuestion(answered: store.myData?.profile.alcohol?.value) { [store, analytics] in
            // Capture the screen at the tap so the answer is checked against that screen.
            let seen = store.screen
            return { choice in
                Task {
                    switch await store.apply(.alcohol(choice), as: seen) {
                    case .saved: analytics?.event(.alcoholAnswered)
                    case .refused(let message, _): send(.refused(message))
                    }
                }
            }
        }
    }
}
