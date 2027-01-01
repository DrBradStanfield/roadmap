import SwiftUI

/// A card of suggestions: one List row for each, so opening one never resizes the others.
struct PlanCardView: View {
    let card: PlanCard
    /// The row the tour's second tip points at.
    var tipRow: String? = nil
    var question: ((Suggestion) -> AnyView?)?
    var askAboutAlcohol: AlcoholQuestion? = nil
    var seen: (ReviewMoment.Event) -> Void = { _ in }

    var body: some View {
        let above = card.badge == nil ? 0 : 1
        if let badge = card.badge {
            HStack(spacing: 12) {
                Text(card.category.replacingOccurrences(of: "_", with: " ").capitalized).font(.headline)
                Spacer()
                StatusCapsule(label: badge, tone: card.priority)
            }
            .accessibilityAddTraits(.isHeader)
            .padding([.horizontal, .top], 16)
            .padding(.bottom, 4)
            .bandRow(.top, hairline: false)
        }
        BandCard(card.suggestions.map(PlanRow.init), above: above) { row in
            let view = SuggestionRow(suggestion: row.suggestion, dismiss: dismiss(for: row.suggestion), extra: question?(row.suggestion))
                .onAppear { seen(.cardAppeared(row.id)) }
                .onDisappear { seen(.cardDisappeared(row.id)) }
            // Keep bandRow outside tourTip so the popover cannot hide it.
            if row.id == tipRow { view.tourTip(FoundationTip()) } else { view }
        }
    }

    func dismiss(for suggestion: Suggestion) -> AlcoholDismiss? {
        guard suggestion.id == Suggestion.reduceAlcohol, let askAboutAlcohol, let words = suggestion.alcoholQuestion?.value else { return nil }
        return AlcoholDismiss(question: askAboutAlcohol, words: words)
    }
}

/// A suggestion under its scroll id.
struct PlanRow: Identifiable {
    let suggestion: Suggestion
    var id: String { suggestion.anchor }
}

extension PlanCard {
    /// Over a run of suggestions, whose category heads the card only beside it (US-60 AC9).
    var badge: String? { suggestions.count > 1 && !hidesHeading ? PlanCardWords.priority[priority] : nil }
}

/// A quiet label at the top of a card, or of a part of one.
struct CardLabel: View {
    let text: String
    var symbol: String? = nil
    var tint: Color? = nil

    var body: some View {
        HStack(spacing: 5) {
            if let symbol { Image(systemName: symbol).foregroundStyle(tint ?? Color.status(nil)).accessibilityHidden(true) }
            Text(text)
        }
        .font(.footnote.weight(.semibold))
        .foregroundStyle(Color.status(nil))
        .accessibilityAddTraits(.isHeader)
        .padding(.horizontal, 16)
        .padding(.top, 12)
    }
}

extension RoundedRectangle {
    static let cardShape = RoundedRectangle(cornerRadius: 20, style: .continuous)
}

struct CardRows<Item: Identifiable, Row: View>: View {
    @Environment(\.pixelLength) private var pixel
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row

    init(_ items: [Item], @ViewBuilder row: @escaping (Item) -> Row) { (self.items, self.row) = (items, row) }

    var body: some View {
        ForEach(items) { item in
            if item.id != items.first?.id {
                // Rows can start on a half pixel, where a line's two edges round to none or two; the offset keeps it at one.
                Color(.separator).frame(height: pixel).offset(y: pixel * 0.2).padding(.horizontal, 16).accessibilityHidden(true)
            }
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

struct SuggestionTitle: View {
    let title: String
    var font = Font.headline

    var body: some View {
        Text(title)
            .font(font)
            .foregroundStyle(.primary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct SuggestionRow: View {
    var font = Font.headline
    var detailOverlay: AnyView?
    let title: String
    var line: String?
    let details: Suggestion?
    var dismiss: AlcoholDismiss?
    var extra: AnyView?
    var lead: AnyView?
    var open: Binding<Bool>?
    @State private var ownOpen: OpenCard?
    private var expanded: Bool { open?.wrappedValue ?? (ownOpen != nil) }
    @Environment(OpenWork.self) private var openWork: OpenWork?
    @State private var art: SceneArt?
    @Environment(\.figureEngine) private var figureEngine
    @State private var dismissFlow = AlcoholDismissFlow.idle
    @Environment(\.dynamicTypeSize) private var typeSize

    /// A plain tip shows its whole text and opens nothing. One with evidence opens, whatever the engine says.
    private(set) var plain = false

    init(suggestion: Suggestion, dismiss: AlcoholDismiss?, extra: AnyView? = nil) {
        self.extra = extra
        (title, details, self.dismiss, plain) = (suggestion.title, suggestion, dismiss, suggestion.plain == true && !suggestion.hasEvidence)
        if plain { line = suggestion.description }
    }

    init(title: String, font: Font = .headline, line: String? = nil, details: Suggestion?, extra: AnyView? = nil, lead: AnyView? = nil, open: Binding<Bool>? = nil, detailOverlay: AnyView? = nil) {
        self.font = font
        self.detailOverlay = detailOverlay
        (self.title, self.line, self.details, self.extra, self.lead, self.open) = (title, line, details, extra, lead, open)
    }

    private func send(_ event: AlcoholDismissFlow.Event, save: ((MyData.Alcohol) -> Void)? = nil) {
        let next = AlcoholDismissFlow.transition(dismissFlow, event)
        dismissFlow = next.state
        if let answer = next.saves { save?(answer) }
    }

    private func toggle() {
        guard ownOpen == nil else { return ownOpen = nil }
        let card = OpenCard()
        openWork?.opened(card)
        ownOpen = card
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
                VStack(alignment: .leading, spacing: 6) { SuggestionTitle(title: title, font: font); lineText }.accessibilityElement(children: .combine)
                if let details { ProductDetails(suggestion: details) }
            }
            .padding(16)
        } else {
            disclosure
        }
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
                    withAnimation(.opening) {
                        if let open { open.wrappedValue.toggle() } else { toggle() }
                    }
                } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            SuggestionTitle(title: title, font: font)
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
                .overlay { detailOverlay }
                .transition(.opacity)
            }
        }
        // A List row lays out at its old height while it opens, which crushed the drawing.
        .fixedSize(horizontal: false, vertical: true)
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
            if !suggestion.description.isEmpty {
                Text(suggestion.description)
                    .font(.subheadline)
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let figure = suggestion.figure?.value { CardFigureView(card: figure, art: art).padding(.top, 4) }
            ProductDetails(suggestion: suggestion)
            EvidenceDetails(reason: suggestion.reason, guidelines: suggestion.guidelines ?? [], references: suggestion.references ?? [],
                            heading: PlanCardWords.evidence(reason: suggestion.reason))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct ProductDetails: View {
    let suggestion: Suggestion

    var body: some View {
        if let link = suggestion.link, link.isSourceLink {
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
    @Environment(\.linkRoom) private var linkRoom

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !guidelines.isEmpty { FlowTags(tags: guidelines) }
            if reason != nil || (heading != nil && !references.isEmpty) {
                VStack(alignment: .leading, spacing: 4) {
                    if let heading { Text(heading).font(.subheadline.weight(.semibold)) }
                    if let reason { Text(reason).font(.subheadline).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true) }
                }
            }
            if !references.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(references, id: \.url) { reference in
                        if reference.url.isSourceLink {
                            Link(destination: reference.url) { ReferenceLabel(text: reference.label, linked: true) }
                        } else {
                            ReferenceLabel(text: reference.label, linked: false)
                        }
                    }
                }
                .tint(Color.accentColor)
                .padding(.trailing, linkRoom)
            }
        }
    }
}

/// A hidden icon keeps its room, so plain words wrap and stand as a link's do.
private struct ReferenceLabel: View {
    let text: String
    let linked: Bool

    var body: some View {
        Label { Text(text) } icon: { Image(systemName: "arrow.up.right.square").opacity(linked ? 1 : 0).accessibilityHidden(true) }
            .font(.footnote)
            .foregroundStyle(linked ? Color.accentColor : .secondary)
            .multilineTextAlignment(.leading)
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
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
    static let why = "Why this suggestion?"
    static let sources = "Sources"
    static let priority = ["urgent": "Urgent", "attention": "Next step"]
    static func evidence(reason: String?) -> String { (reason ?? "").isEmpty ? sources : why }
}

struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.spring(duration: 0.25), value: configuration.isPressed)
    }
}
