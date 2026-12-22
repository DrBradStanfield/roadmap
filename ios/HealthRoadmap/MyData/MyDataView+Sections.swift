import SwiftUI

/// My health's topic sections: headings, plan cards and each topic's rows. Split out of MyDataView.swift.
extension MyDataView {
    /// A topic's heading, a row in the list's own flow, so the pills can scroll to it; any
    /// controls at its trailing end (Blood tests: lab upload and Sync, round 7). At the largest
    /// sizes a one-word title shrinks to one line and any controls go under it, so no word
    /// breaks ("Supplem-ents", TextSizeLayoutTests, US-25 AC26).
    /// Tour tip 3 (US-57 AC7) rides on Blood tests' heading; its action, the lab upload, is the tour's (`tourList`).
    /// "Upload labs" sits on the topics `uploadLabsEvent` names (US-73 AC14) and opens the lab upload.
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

    /// One topic as every section draws it: its heading, its rows, its cards, then anything after (a section's
    /// medicines), its question cards where `HealthPage.Questions` puts them.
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

    /// Sleep or Fitness: the Apple Health cards between the topic's heading and its cards. The
    /// section reads Health itself, so a live refresh never rebuilds this list (/simplify, efficiency).
    func liveTopic(_ topic: HealthTopic, _ page: HealthPage, bands: [LiveMetric: Vo2MaxBands] = [:]) -> some View {
        LiveCardsSection(metrics: topic.liveMetrics, bands: bands, keepsReconnect: topic == .fitness, hasCards: !page[topic].isEmpty) {
            liveDetail = $0
        } header: {
            heading(topic, page)
        } footer: {
            cardSection(page[topic].cards, page: page)
        }
    }

    /// Why there is no plan yet, when there is none: health-core's PlanError needs sex and
    /// height, set in Settings; any other failure in the engine's words.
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

    /// Plan cards in the plan's own card style, each run of one category and priority as one card (`PlanCard.grouped`).
    /// A card on screen is the plan shown, which the review prompt waits for (US-25 AC10); the first Weight & diabetes
    /// card carries tour tip 2. The missing-waist card has a row under it to the measuring steps.
    @ViewBuilder
    private func cardSection(_ cards: [PlanCard], page: HealthPage, heading: String? = nil) -> some View {
        if !cards.isEmpty {
            Section {
                ForEach(PlanCard.grouped(cards), id: \.anchor) { card in
                    let view = PlanCardView(card: card, askAboutAlcohol: card.asking(alcoholQuestion), footer: cardFoot(for: card))
                        .onAppear { planCard(.cardAppeared(card.anchor)) }
                        .onDisappear { planCard(.cardDisappeared(card.anchor)) }
                    // The row's insets and clear ground outermost, over the tip's popover, which hid them: the
                    // first Weight card sat 20 pt in, on a white row, lower than the rest (seen 2026-12-09).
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

    /// The missing-waist card's foot: a row to the measuring steps, opened by My health's own page route.
    private func cardFoot(for card: PlanCard) -> AnyView? {
        guard card.suggestions.contains(where: { $0.id == Suggestion.measureWaist }) else { return nil }
        return AnyView(MeasureWaistLink(engine: engine) { libraryPage = $0 })
    }

    /// Supplements as the engine lays them out. With the suggested list (`myData.supplements.list`, US-80 AC13) the list
    /// holds the supplement cards, so the topic draws its heading and the list alone, as the web does. Without it (an
    /// engine before US-80, or no plan), in `SupplementParts`' order (US-73 AC19): what the person takes and the add
    /// control under its heading, then the general cards under theirs.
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

    /// Weight & diabetes (Brad, round 2): waist-to-height, weight with its BMI, HbA1c.
    func weightRows(_ page: HealthPage) -> some View {
        Section {
            // Tour tip 1 (US-57 AC4) on the first row. The ratio's row opens the waist page, where
            // waist is added or corrected; with no ratio (no waist yet), the waist row itself.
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

    /// The cholesterol rows in the engine's order, as the lab printed them, with non-HDL in its place.
    func cholesterolRows(_ page: HealthPage) -> some View {
        Section {
            ForEach(page.lipids) { lipid in
                switch lipid {
                case .row(let row):
                    metric(row, column: page.lipidColumn)
                // Non-HDL is total cholesterol less HDL: its row opens the page the engine names (total cholesterol's), which explains it.
                case .nonHdl(let tile, let total):
                    metric(total, label: ValueRow(label: tile.label, value: tile.value, unit: tile.unit, day: total.latest?.day,
                                                  tint: MetricChart.colors(for: "total_cholesterol")[0], column: page.lipidColumn))
                }
            }
        }
        .listSectionSpacing(.compact)
    }

    /// Every blood test, the lab's eGFR under creatinine, then the other lab tests, then "Add blood test".
    func bloodTestRows(_ page: HealthPage) -> some View {
        Section {
            ForEach(page.bloodTests) { row in
                metric(row, column: page.bloodColumn)
                if row.metric == "creatinine", let egfr = page.egfr { egfrRow(egfr, column: page.bloodColumn) }
            }
            ForEach(page.labs) { lab in
                metric(lab, label: Self.valueRow(lab, tint: MetricChart.labTint, column: page.bloodColumn))
            }
            // A row like "Add another supplement"; a test found by name opens its entry.
            Button { send(.show(.addingTest(nil))) } label: { Label("Add blood test", systemImage: "plus.circle.fill") }
        }
        .listSectionSpacing(.compact)
    }

    /// The eGFR row under creatinine, as main draws it: label "eGFR", "Lab result" or "Calculated" before the date, the
    /// previous value and trend, in creatinine's tint; no stage word, colour or range (Brad 2026-12-09).
    func egfrRow(_ egfr: (data: EgfrRow, page: MyData.Row), column: ValueRow.Column) -> some View {
        metric(egfr.page, label: Self.egfrValueRow(egfr.data, column: column))
    }

    /// The eGFR as a row, on My health and on the page its row opens (US-77 AC46).
    static func egfrValueRow(_ egfr: EgfrRow, column: ValueRow.Column? = nil) -> ValueRow {
        ValueRow(label: "eGFR", value: egfr.value, unit: egfr.unit, day: egfr.day, target: egfr.source == "lab" ? "Lab result" : "Calculated",
                 previous: egfr.previous, trend: egfr.trend, tint: MetricChart.colors(for: "creatinine")[0], column: column)
    }

    /// The reduce-alcohol card's question (US-60), as the plan cards ask it. The engine's plan decides
    /// whether the card shows (a non-drinker has none). Called at the tap, it checks the answer against the screen then.
    private var alcoholQuestion: AlcoholQuestion {
        AlcoholQuestion(answered: store.myData?.profile.alcohol?.value) { [store, analytics] in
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
