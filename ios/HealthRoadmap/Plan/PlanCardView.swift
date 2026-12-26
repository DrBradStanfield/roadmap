import SwiftUI

struct PlanRow: Identifiable {
    let suggestion: Suggestion
    /// Its card's priority, on the first row of a headed card only.
    let badge: String?

    /// Also the row's scroll id.
    var id: String { suggestion.anchor }
}

extension PlanCard {
    static func rows(_ cards: [PlanCard]) -> [PlanRow] {
        grouped(cards).flatMap { card in
            card.suggestions.enumerated().map { index, suggestion in
                PlanRow(suggestion: suggestion, badge: index == 0 && card.suggestions.count > 1 && !card.hidesHeading && PlanCardWords.priority[card.priority] != nil ? card.priority : nil)
            }
        }
    }
}

struct PlanRowView: View {
    let row: PlanRow
    var label: String? = nil
    var askAboutAlcohol: AlcoholQuestion? = nil
    var footer: AnyView? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if label != nil || row.badge != nil { PartLabel(label ?? "", priority: row.badge) }
            SuggestionRow(suggestion: row.suggestion, dismiss: dismiss)
            footer
        }
    }

    var dismiss: AlcoholDismiss? {
        guard row.suggestion.id == Suggestion.reduceAlcohol, let askAboutAlcohol, let words = row.suggestion.alcoholQuestion?.value else { return nil }
        return AlcoholDismiss(question: askAboutAlcohol, words: words)
    }
}

/// The quiet words over a part of a topic's card.
struct PartLabel: View {
    let text: String
    var note: String?
    var priority: String?

    init(_ text: String, note: String? = nil, priority: String? = nil) { (self.text, self.note, self.priority) = (text, note, priority) }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 12) {
                if !text.isEmpty { Text(text).font(.footnote.weight(.semibold)) }
                Spacer(minLength: 0)
                if let priority, let label = PlanCardWords.priority[priority] { StatusCapsule(label: label, tone: priority) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            if let note { Text(note).font(.footnote) }
        }
        .foregroundStyle(Color.status(nil))
        .padding([.horizontal, .top], 16)
        .padding(.bottom, -6)
    }
}

extension RoundedRectangle {
    static let cardShape = RoundedRectangle(cornerRadius: 20, style: .continuous)
}

extension View {
    /// For a List row that pads itself by 16: its words then line up with List's own rows, 20 from the card's edge.
    func paddedRow() -> some View {
        listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
            .alignmentGuide(.listRowSeparatorLeading) { _ in 16 }
            .alignmentGuide(.listRowSeparatorTrailing) { $0.width - 16 }
    }
}

struct CardRows<Item: Identifiable, Row: View>: View {
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row

    init(_ items: [Item], @ViewBuilder row: @escaping (Item) -> Row) { (self.items, self.row) = (items, row) }

    var body: some View {
        ForEach(items) { item in
            if item.id != items.first?.id { Divider().padding(.horizontal, 16) }
            row(item)
        }
    }
}

struct AlcoholDismiss {
    let question: AlcoholQuestion
    let words: AlcoholWords
    let label: String
    /// “I still drink” has no answer and saves nothing.
    let choices: [(label: String, action: AlcoholQuestion.Action)]

    init?(question: AlcoholQuestion, words: AlcoholWords) {
        guard let label = words.dismiss else { return nil }
        let choices = (words.choices ?? []).compactMap { choice -> (label: String, action: AlcoholQuestion.Action)? in
            guard let raw = choice.answer else { return (label: choice.label, action: .explain) }
            guard let answer = MyData.Alcohol(rawValue: raw) else { return nil }
            return (label: choice.label, action: .save(answer))
        }
        guard !choices.isEmpty else { return nil }
        (self.question, self.words, self.label, self.choices) = (question, words, label, choices)
    }
}

struct AlcoholQuestion {
    let drinks: Bool
    /// Record the screen at the Dismiss tap and return the save for that dialog.
    let ask: @MainActor () -> (MyData.Alcohol) -> Void

    init(answered: MyData.Alcohol?, ask: @escaping @MainActor () -> (MyData.Alcohol) -> Void) {
        drinks = answered == .drinks
        self.ask = ask
    }

    enum Action: Equatable { case save(MyData.Alcohol), explain }

    var hint: String { drinks ? "Asks whether you still drink alcohol" : "Asks whether you drink alcohol" }
}

struct SuggestionRow: View {
    let title: String
    var line: String?
    let details: Suggestion?
    var dismiss: AlcoholDismiss?
    var extra: AnyView?
    var lead: AnyView?
    var open: Binding<Bool>?
    @State private var ownExpanded = false
    private var expanded: Bool { open?.wrappedValue ?? ownExpanded }
    @State private var art: SceneArt?
    @Environment(\.figureEngine) private var figureEngine
    @State private var dismissFlow = AlcoholDismissFlow.idle
    @Environment(\.dynamicTypeSize) private var typeSize

    /// A plain tip shows its whole text and opens nothing. One with evidence opens, whatever the engine says.
    private(set) var plain = false

    init(suggestion: Suggestion, dismiss: AlcoholDismiss?) {
        (title, details, self.dismiss, plain) = (suggestion.title, suggestion, dismiss, suggestion.plain == true && !suggestion.hasEvidence)
        if plain { line = suggestion.description }
    }

    init(title: String, line: String? = nil, details: Suggestion?, extra: AnyView? = nil, lead: AnyView? = nil, open: Binding<Bool>? = nil) {
        (self.title, self.line, self.details, self.extra, self.lead, self.open) = (title, line, details, extra, lead, open)
    }

    private func send(_ event: AlcoholDismissFlow.Event, save: ((MyData.Alcohol) -> Void)? = nil) {
        let next = AlcoholDismissFlow.transition(dismissFlow, event)
        dismissFlow = next.state
        if let answer = next.saves { save?(answer) }
    }

    /// Mark sourced cards for App Review 1.4.1.
    @ViewBuilder
    private var sourcesMark: some View {
        if details?.hasSources == true {
            Text("Sources").font(.caption).foregroundStyle(.secondary).fixedSize()
                .accessibilityLabel("Has sources")
                .accessibilityIdentifier("plan.sourcesMark")
        }
    }

    var body: some View {
        if plain {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 6) { titleText; lineText }.accessibilityElement(children: .combine)
                if let details { ProductDetails(suggestion: details) }
            }
            .padding(16)
        } else {
            disclosure
        }
    }

    private var titleText: some View {
        Text(title)
            .font(.headline)
            .foregroundStyle(.primary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var lineText: some View {
        if let line {
            Text(line).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var disclosure: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 0) {
                lead
                Button {
                    withAnimation(.spring(duration: 0.35, bounce: 0.2)) {
                        if let open { open.wrappedValue.toggle() } else { ownExpanded.toggle() }
                    }
                } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            titleText
                            if !typeSize.isAccessibilitySize { sourcesMark }
                            Image(systemName: "chevron.down")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tertiary)
                                .rotationEffect(.degrees(expanded ? 180 : 0))
                                .accessibilityHidden(true)
                        }
                        lineText
                        if typeSize.isAccessibilitySize { sourcesMark }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressableStyle())
                .sensoryFeedback(.selection, trigger: expanded)
                .accessibilityValue(expanded ? "Expanded" : "Collapsed")
                .accessibilityHint(expanded ? "Collapses the details" : "Shows the details")
                .accessibilityIdentifier("plan.suggestion")
            }

            if expanded {
                VStack(alignment: .leading, spacing: 12) {
                    if let details { SuggestionDetails(suggestion: details, art: art) }
                    extra
                    if let dismiss { dismissButton(dismiss) }
                }
                .transition(.opacity)
            }
        }
        .padding(16)
        .clipped()
        .task(id: details?.figure?.value?.figure) {
            guard let key = details?.figure?.value?.figure else { return }
            art = await figureEngine?.libraryFigure(key)
        }
    }

    private func dismissButton(_ dismiss: AlcoholDismiss) -> some View {
        Button(dismiss.label) { send(.tap(save: dismiss.question.ask())) }
            .font(.subheadline.weight(.medium))
            .buttonStyle(.bordered)
            .controlSize(.small)
            .confirmationDialog(dismiss.words.title, isPresented: Binding(get: { dismissFlow.asking != nil }, set: { if !$0 { send(.dialogClosed) } }), titleVisibility: .visible, presenting: dismissFlow.asking) { save in
                ForEach(dismiss.choices, id: \.label) { choice in
                    Button(choice.label) { send(.choose(choice.action, stillDrinks: dismiss.words.stillDrinks), save: save) }
                }
            } message: { _ in
                Text(dismiss.words.message)
            }
            .messageAlert("", Binding(get: { dismissFlow.telling }, set: { if $0 == nil { send(.alertClosed) } }))
            .accessibilityHint(dismiss.question.hint)
            .accessibilityIdentifier("plan.dismissAlcohol")
    }
}

/// Never cut the description: a cut line could drop its qualification.
struct SuggestionDetails: View {
    let suggestion: Suggestion
    var art: SceneArt?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let figure = suggestion.figure?.value { CardFigureView(card: figure, art: art) }
            if !suggestion.description.isEmpty {
                Text(suggestion.description)
                    .font(.subheadline)
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ProductDetails(suggestion: suggestion)
            EvidenceDetails(reason: suggestion.reason, guidelines: suggestion.guidelines ?? [], references: suggestion.references ?? [],
                            heading: PlanCardWords.why)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct ProductDetails: View {
    let suggestion: Suggestion

    var body: some View {
        if let link = suggestion.link {
            Link(destination: link) {
                Label("View product", systemImage: "arrow.up.right.square")
                    .font(.subheadline.weight(.medium))
            }
        }
        if let ingredients = suggestion.ingredients, !ingredients.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(ingredients, id: \.self) { ingredient in
                    Label(ingredient, systemImage: "circle.fill")
                        .labelStyle(BulletLabelStyle())
                }
            }
            .font(.subheadline)
        }
    }
}

struct EvidenceDetails: View {
    let reason: String?
    let guidelines: [String]
    let references: [Suggestion.Reference]
    var heading: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !guidelines.isEmpty { FlowTags(tags: guidelines) }
            if let reason {
                VStack(alignment: .leading, spacing: 4) {
                    if let heading { Text(heading).font(.subheadline.weight(.semibold)) }
                    Text(reason).font(.subheadline).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
                }
            }
            if !references.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(references, id: \.url) { reference in
                        Link(destination: reference.url) {
                            Label(reference.label, systemImage: "arrow.up.right.square")
                                .font(.footnote)
                                .multilineTextAlignment(.leading)
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                    }
                }
            }
        }
    }
}

private struct FlowTags: View {
    let tags: [String]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { chips }
            VStack(alignment: .leading, spacing: 6) { chips }
        }
    }

    private var chips: some View {
        ForEach(tags, id: \.self) { tag in
            Text(tag)
                .font(.caption.weight(.medium))
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Color.accentColor.opacity(0.12), in: Capsule())
                .foregroundStyle(Color.accentColor)
        }
    }
}

private struct BulletLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            configuration.icon.font(.system(size: 5)).foregroundStyle(.secondary)
            configuration.title
        }
    }
}

enum PlanCardWords {
    static let suggestions = "Suggestions"
    static let why = "Why this suggestion?"
    static let priority = ["urgent": "Urgent", "attention": "Next step"]
}

struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.spring(duration: 0.25), value: configuration.isPressed)
    }
}
