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

    /// What a topic holds, one way for every topic. Apple Health decides as it is drawn whether Sleep and Fitness show.
    @ViewBuilder
    func drawn(_ topic: DrawnTopic, _ page: HealthPage, _ data: MyData) -> some View {
        if topic.parts.contains(.live) {
            LiveCardsSection(metrics: topic.topic.liveMetrics, bands: topic.topic == .fitness ? data.vo2Bands?.value.map { [.vo2Max: $0] } ?? [:] : [:],
                             keepsReconnect: topic.topic == .fitness, hasCards: !page[topic.topic].isEmpty, open: { liveDetail = $0 }) { live in
                parts(topic, page, data, live: live)
            }
        } else {
            parts(topic, page, data, live: nil)
        }
    }

    private func parts(_ topic: DrawnTopic, _ page: HealthPage, _ data: MyData, live: LiveRows?) -> some View {
        banded(topic.topic, page) {
            ForEach(topic.identified, id: \.id) { _, part in
                switch part {
                case .values(let values, let adds): valueCard(values, adds: adds, tipRow: topic.topic == .weight ? Self.snapshotRow(page) : nil)
                case .cards(let cards, let heading, let questions): planCards(cards, page: page, questions: questions, heading: heading)
                case .questions(let cards): questionCards(cards)
                case .medicines(let rows): MedicationsSection(rows: rows) { send(.show(.medicine($0))) }
                case .live: live
                case .providerMedicines: ProviderMedicineSection(page: medicines)
                case .screeningNote(let note): ScreeningNote(note: note)
                case .screenings(let sections, let suggestions):
                    ScreeningsSection(data: data, sections: sections, suggestions: suggestions, pendingScreening: $pendingScreening) { send(.show(.screening($0))) }
                case .supplements(let supplements): supplementCards(supplements, data.supplements)
                }
            }
        }
    }

    @ViewBuilder
    private func supplementCards(_ drawn: DrawnTopic.Supplements, _ supplements: SupplementsView) -> some View {
        if let list = drawn.list {
            SuggestedSupplementsSection(store: store, supplements: supplements, list: list, others: drawn.others, stopped: drawn.stopped, add: drawn.add,
                                        saved: saved, show: { send(.show($0)) }, products: products)
        } else {
            SupplementsSection(store: store, active: drawn.others, stopped: drawn.stopped, heading: drawn.heading, add: drawn.add,
                               saved: saved, show: { send(.show($0)) })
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
    private func planCards(_ cards: [PlanCard], page: HealthPage, questions: [String: QuestionCard], heading: String?) -> some View {
        if let heading { PartHeading(text: heading).bandRow(.bare, padding: 16) }
        ForEach(cards, id: \.anchor) { card in
            PlanCardView(card: card, tipRow: page.firstWeightCard, question: { suggestion in
                questions[suggestion.id].map { link in
                    AnyView(Button { send(.show(.questionCard(link))) } label: {
                        HStack {
                            Text(link.label).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                        }
                    }.buttonStyle(.borderless))
                }
            }, askAboutAlcohol: card.asking(alcoholQuestion), seen: planCard)
        }
    }

    /// A card of numbers, whose values line up in one column.
    @ViewBuilder
    private func valueCard(_ values: [DrawnTopic.Value], adds: Bool, tipRow: String?) -> some View {
        // Blood pressure stands alone, so it needs no column.
        let column = values.first?.page.metric == MyData.bloodPressure ? nil : ValueRow.Column(values.map(\.width))
        BandCard(values, below: adds ? 1 : 0) { value in
            let row = metric(value.page, label: value.row(column))
            // Keep bandRow outside tourTip so the popover cannot hide it.
            if value.id == tipRow { row.tourTip(SnapshotTip()) } else { row }
        }
        if adds {
            AddRow(title: phoneWords.bloodTest.addTitle) { send(.show(.addingTest(nil))) }
                .bandRow(BandRow(values.count, of: values.count + 1))
        }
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
