import SwiftUI

extension MyDataView {
    private func heading(_ topic: HealthTopic, _ page: HealthPage) -> some View {
        TopicHeading(page.title(topic), anchor: topic.anchor, tourTip: topic == .bloodTests) {
            if let event = topic.uploadLabsEvent {
                Button(uploadLabsLabel) {
                    analytics?.event(event)
                    send(.show(.sheet(.labs)))
                }
                .accessibilityHint("Upload a lab report or clinic letter")
            }
        }
    }

    @ViewBuilder
    func topicSection(_ topic: HealthTopic, _ page: HealthPage, cardsHeading: String? = nil,
                              @ViewBuilder rows: () -> some View = { EmptyView() },
                              @ViewBuilder after: () -> some View = { EmptyView() }) -> some View {
        let questions = page.questions[topic] ?? HealthPage.Questions()
        let cards = page[topic].cards
        let above = Array(cards.prefix(questions.cardsAbove))
        let below = Array(cards.dropFirst(questions.cardsAbove))
        heading(topic, page)
        rows()
        questionCards(questions.underRows, topic)
        cardSection(above, page: page, heading: cardsHeading)
        questionCards(questions.amongCards, topic)
        cardSection(below, page: page, heading: above.isEmpty ? cardsHeading : nil)
        after()
        questionCards(questions.last, topic)
    }

    func liveTopic(_ topic: HealthTopic, _ page: HealthPage, bands: [LiveMetric: Vo2MaxBands] = [:]) -> some View {
        LiveCardsSection(metrics: topic.liveMetrics, bands: bands, keepsReconnect: topic == .fitness, hasCards: !page[topic].isEmpty) {
            liveDetail = $0
        } header: {
            heading(topic, page)
        } footer: {
            cardSection(page[topic].cards, page: page)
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

    @ViewBuilder
    private func cardSection(_ cards: [PlanCard], page: HealthPage, heading: String? = nil) -> some View {
        if !cards.isEmpty {
            Section {
                ForEach(PlanCard.grouped(cards), id: \.anchor) { card in
                    let view = PlanCardView(card: card, askAboutAlcohol: card.asking(alcoholQuestion), footer: cardFoot(for: card))
                        .onAppear { planCard(.cardAppeared(card.anchor)) }
                        .onDisappear { planCard(.cardDisappeared(card.anchor)) }
                    // Keep listRow* modifiers outside tourTip so the popover cannot hide them.
                    Group { if card.anchor == page.firstWeightCard { view.tourTip(FoundationTip()) } else { view } }
                        .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                }
            } header: {
                if let heading { PartHeading(text: heading) }
            }
            .listSectionSpacing(.compact)
        }
    }

    private func cardFoot(for card: PlanCard) -> AnyView? {
        guard card.suggestions.contains(where: { $0.id == Suggestion.measureWaist }) else { return nil }
        return AnyView(MeasureWaistLink(engine: engine) { libraryPage = $0 })
    }

    // When listed is true, the list already holds the supplement cards.
    @ViewBuilder
    func supplementsTopic(_ page: HealthPage, parts: SupplementParts, listed: Bool, @ViewBuilder taking: () -> some View) -> some View {
        let list = taking()
        if listed {
            heading(.supplements, page)
            list
        } else {
            topicSection(.supplements, page, cardsHeading: parts.cardsHeading,
                         rows: { if parts.takingFirst { list } }, after: { if !parts.takingFirst { list } })
        }
    }

    func weightRows(_ page: HealthPage) -> some View {
        Section {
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
        .listSectionSpacing(.compact)
    }

    func cholesterolRows(_ page: HealthPage) -> some View {
        Section {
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
        .listSectionSpacing(.compact)
    }

    func bloodTestRows(_ page: HealthPage) -> some View {
        Section {
            ForEach(page.bloodTests) { row in
                metric(row, column: page.bloodColumn)
                if row.metric == "creatinine", let egfr = page.egfr { egfrRow(egfr, column: page.bloodColumn) }
            }
            ForEach(page.labs) { lab in
                metric(lab, label: Self.valueRow(lab, tint: MetricChart.labTint, column: page.bloodColumn))
            }
            Button { send(.show(.addingTest(nil))) } label: { Label("Add blood test", systemImage: "plus.circle.fill") }
        }
        .listSectionSpacing(.compact)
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
