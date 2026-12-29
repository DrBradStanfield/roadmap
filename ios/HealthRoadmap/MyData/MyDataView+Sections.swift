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

    /// A topic on its own colour: the heading, its cards, and room under the last one.
    func banded(_ topic: HealthTopic, _ page: HealthPage, @ViewBuilder cards: () -> some View) -> some View {
        Group {
            heading(topic, page)
            cards()
            Color.clear.frame(height: 14).accessibilityHidden(true).bandRow(.bare)
        }
        .environment(\.topicBand, page.band(topic))
    }

    func topicSection(_ topic: HealthTopic, _ page: HealthPage, cardsHeading: String? = nil,
                      @ViewBuilder rows: () -> some View = { EmptyView() },
                      @ViewBuilder after: () -> some View = { EmptyView() }) -> some View {
        let questions = page.questions[topic] ?? HealthPage.Questions()
        let cards = page[topic].cards
        let above = Array(cards.prefix(questions.cardsAbove))
        let below = Array(cards.dropFirst(questions.cardsAbove))
        return banded(topic, page) {
            rows()
            questionCards(questions.underRows)
            planCards(above, page: page, links: questions.amongCards, heading: cardsHeading)
            questionCards(questions.amongCards.filter { $0.suggestionId == nil })
            planCards(below, page: page, links: questions.amongCards, heading: above.isEmpty ? cardsHeading : nil)
            after()
            questionCards(questions.last)
        }
    }

    func liveTopic(_ topic: HealthTopic, _ page: HealthPage, bands: [LiveMetric: Vo2MaxBands] = [:]) -> some View {
        LiveCardsSection(metrics: topic.liveMetrics, bands: bands, keepsReconnect: topic == .fitness, hasCards: !page[topic].isEmpty,
                         open: { liveDetail = $0 }) { live in
            topicSection(topic, page, rows: { live })
        }
    }

    private func questionCards(_ cards: [QuestionCard]) -> some View {
        QuestionCardButton(cards: cards) { send(.show(.questionCard($0))) }
    }

    @ViewBuilder
    var planNotice: some View {
        switch store.plan {
        case .needsDetails:
            notice("Your record needs a few details", symbol: "person.text.rectangle", PlanText.needsDetails) {
                Button("Add your details") { send(.show(.sheet(.settings))) }.buttonStyle(.borderless).frame(minHeight: 44)
            }
        case .failed(let reason):
            notice("Some of My health could not be shown", symbol: "exclamationmark.triangle", reason) { EmptyView() }
        case .planned, nil:
            EmptyView()
        }
    }

    private func notice(_ title: String, symbol: String, _ words: String, @ViewBuilder action: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(title, systemImage: symbol).font(.headline)
            Text(words).foregroundStyle(.secondary)
            action()
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .bandRow(.whole)
    }

    @ViewBuilder
    private func planCards(_ cards: [PlanCard], page: HealthPage, links: [QuestionCard], heading: String? = nil) -> some View {
        if !cards.isEmpty {
            if let heading { PartHeading(text: heading).bandRow(.bare, padding: 16) }
            ForEach(PlanCard.grouped(cards), id: \.anchor) { card in
                let view = PlanCardView(card: card, question: { suggestion in
                    guard let link = links.first(where: { $0.suggestionId == suggestion.id }) else { return nil }
                    return AnyView(Button { send(.show(.questionCard(link))) } label: {
                        HStack {
                            Text(link.label).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                        }
                    }.buttonStyle(.borderless))
                }, askAboutAlcohol: card.asking(alcoholQuestion))
                    .onAppear { planCard(.cardAppeared(card.anchor)) }
                    .onDisappear { planCard(.cardDisappeared(card.anchor)) }
                // Keep bandRow outside tourTip so the popover cannot hide it.
                Group { if card.anchor == page.firstWeightCard { view.tourTip(FoundationTip()) } else { view } }
                    .bandRow(.whole)
            }
        }
    }

    // When listed is true, the list already holds the supplement cards.
    @ViewBuilder
    func supplementsTopic(_ page: HealthPage, parts: SupplementParts, listed: Bool, @ViewBuilder taking: () -> some View) -> some View {
        let list = taking()
        if listed {
            banded(.supplements, page) { list }
        } else {
            topicSection(.supplements, page, cardsHeading: parts.cardsHeading,
                         rows: { if parts.takingFirst { list } }, after: { if !parts.takingFirst { list } })
        }
    }

    /// One line of a card of numbers: the row it draws and the page a tap opens.
    struct ValueLine: Identifiable {
        let id: String
        let page: MyData.Row
        let label: ValueRow
    }

    func valueCard(_ lines: [ValueLine], below: Int = 0) -> some View {
        BandCard(lines, below: below) { line in
            let row = metric(line.page, label: line.label)
            // Keep bandRow outside tourTip so the popover cannot hide it.
            if line.id == Self.firstRow { row.tourTip(SnapshotTip()) } else { row }
        }
    }

    private func line(_ row: MyData.Row, id: String? = nil, card: Bool = false, column: ValueRow.Column? = nil) -> ValueLine {
        ValueLine(id: id ?? row.id, page: row, label: Self.valueRow(row, tint: MetricChart.colors(for: row.metric)[0], card: card, column: column))
    }

    private func egfrLine(_ page: HealthPage, _ column: ValueRow.Column) -> ValueLine? {
        page.egfr.map { ValueLine(id: "egfr.plan", page: $0.page, label: Self.egfrValueRow($0.data, column: column)) }
    }

    func weightRows(_ page: HealthPage) -> some View {
        let first: ValueLine? = page.waist.map { waist in
            guard let ratio = page.whtr else { return line(waist, id: Self.firstRow, column: page.weightColumn) }
            return ValueLine(id: Self.firstRow, page: waist,
                             label: ValueRow(label: ratio.history.label, value: ratio.latest.value, unit: "", day: ratio.latest.day,
                                             target: page.waistLine, previous: ratio.previous, trend: ratio.trend, tint: MetricChart.colors(for: "waist")[0], column: page.weightColumn))
        }
        let weight: ValueLine? = page.weight.map { weight in
            ValueLine(id: weight.id, page: weight,
                      label: ValueRow(label: weight.label, value: weight.latest?.value, unit: weight.unit, day: weight.latest?.day,
                                      target: page.weightTarget, previous: weight.previous, trend: weight.trend ?? [], tint: MetricChart.colors(for: weight.metric)[0], column: page.weightColumn))
        }
        return valueCard([first, weight, page.hba1c.map { line($0, column: page.weightColumn) }].compactMap { $0 })
    }

    @ViewBuilder
    func pressureRows(_ page: HealthPage) -> some View {
        if let pressure = page.pressure { valueCard([line(pressure, card: pressure.latest != nil)]) }
        if let creatinine = page.creatinine {
            valueCard([line(creatinine, column: page.pressureColumn), egfrLine(page, page.pressureColumn)].compactMap { $0 })
        }
    }

    func cholesterolRows(_ page: HealthPage) -> some View {
        valueCard(page.lipids.map { lipid in
            switch lipid {
            case .row(let row):
                line(row, column: page.lipidColumn)
            case .nonHdl(let tile, let total):
                ValueLine(id: lipid.id, page: total, label: ValueRow(label: tile.label, value: tile.value, unit: tile.unit, day: total.latest?.day,
                                                                     tint: MetricChart.colors(for: "total_cholesterol")[0], column: page.lipidColumn))
            }
        })
    }

    @ViewBuilder
    func bloodTestRows(_ page: HealthPage) -> some View {
        let tests = page.bloodTests.flatMap { row in
            [line(row, column: page.bloodColumn), row.metric == "creatinine" ? egfrLine(page, page.bloodColumn) : nil].compactMap { $0 }
        }
        let labs = page.labs.map { ValueLine(id: $0.id, page: $0, label: Self.valueRow($0, tint: MetricChart.labTint, column: page.bloodColumn)) }
        valueCard(tests + labs, below: 1)
        AddRow(title: "Add blood test") { send(.show(.addingTest(nil))) }
            .bandRow(BandRow(tests.count + labs.count, of: tests.count + labs.count + 1))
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
