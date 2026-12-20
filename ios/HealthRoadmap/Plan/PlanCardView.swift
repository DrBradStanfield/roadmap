import SwiftUI

/// One card of the plan: a single suggestion, or a grouped card holding two or
/// more of one category (the web's `GroupedSuggestionCard` in ResultsPanel.tsx).
struct PlanCardView: View {
    let card: PlanCard
    /// Opens "Do you drink alcohol?" (US-60); only the reduce-alcohol suggestion offers it.
    var askAboutAlcohol: AlcoholQuestion? = nil
    /// A row at the foot of the card, inside its ground (the missing-waist card's About row, which draws its own hairline).
    var footer: AnyView? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if card.suggestions.count > 1 {
                if !card.hidesHeading {
                    CardHeading(category: card.category, title: card.category.replacingOccurrences(of: "_", with: " ").capitalized) {
                        PriorityBadge(priority: card.priority)
                    }
                }
                CardRows(card.suggestions) { suggestion in
                    SuggestionRow(suggestion: suggestion, showsIcon: false, dismiss: dismiss(for: suggestion))
                }
            } else if let suggestion = card.suggestions.first {
                SuggestionRow(suggestion: suggestion, showsIcon: true, dismiss: dismiss(for: suggestion))
            }
            footer
        }
        .cardGround()
    }

    /// The Dismiss action and the words the engine sent for it, on the reduce-alcohol suggestion
    /// only (US-60): no other card can be dismissed, and with no words (an older engine) none shows.
    func dismiss(for suggestion: Suggestion) -> AlcoholDismiss? {
        guard suggestion.id == Suggestion.reduceAlcohol, let askAboutAlcohol, let words = suggestion.alcoholQuestion?.value else { return nil }
        return AlcoholDismiss(question: askAboutAlcohol, words: words)
    }
}

/// A grouped card's heading row: the category's icon square, the title, anything trailing (the priority badge).
/// Nutrition, Medications and every other grouped card draw it here.
struct CardHeading<Trailing: View>: View {
    let category: String
    let title: String
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 12) {
            CategoryIcon(category: category)
            Text(title).font(.headline)
            Spacer()
            trailing
        }
        .accessibilityAddTraits(.isHeader)
        .padding([.horizontal, .top], 16)
        .padding(.bottom, 4)
    }
}

extension RoundedRectangle {
    /// The cards' rounded shape: plan cards, the library's drawings and its urgent ground.
    static let cardShape = RoundedRectangle(cornerRadius: 20, style: .continuous)
}

extension View {
    /// A plan card's ground: the grouped background in the cards' rounded shape.
    func cardGround() -> some View {
        background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle.cardShape)
    }
}

/// A grouped card's rows (Brad 2026-12-09): no line under the card's heading, one hairline between each pair of
/// rows, the same inset everywhere, none after the last. Every grouped card draws its rows through this.
struct CardRows<Item: Identifiable, Row: View>: View {
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row

    init(_ items: [Item], @ViewBuilder row: @escaping (Item) -> Row) { (self.items, self.row) = (items, row) }

    var body: some View {
        ForEach(items) { item in
            if item.id != items.first?.id { Divider().padding(.leading, 16) }
            row(item)
        }
    }
}

/// A Dismiss button: the question and the engine's words for it (US-60 AC7), its own word and
/// the dialog's buttons included (health-core ALCOHOL_DISMISS and alcoholChoices, lead M22).
struct AlcoholDismiss {
    let question: AlcoholQuestion
    let words: AlcoholWords
    let label: String
    /// The dialog's buttons in order: an answer saves it; no answer ("I still drink") saves nothing.
    let choices: [(label: String, action: AlcoholQuestion.Action)]

    /// Nil when the engine sent no word or no buttons (an older engine): no Dismiss shows.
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

/// The reduce-alcohol card's question (US-60 AC3). Unanswered, it asks "Do you drink
/// alcohol?"; a drinker is asked "Do you still drink alcohol?"; a non-drinker has no card
/// (the engine's plan), so no question. `ask`, called at Dismiss's tap, records the screen
/// then and returns the save for the answer. Web twin: widget-src/src/components/AlcoholQuestion.tsx.
struct AlcoholQuestion {
    let drinks: Bool
    let ask: @MainActor () -> (MyData.Alcohol) -> Void

    init(answered: MyData.Alcohol?, ask: @escaping @MainActor () -> (MyData.Alcohol) -> Void) {
        drinks = answered == .drinks
        self.ask = ask
    }

    /// What a choice does: save an answer, or explain why the card stays ("I still drink").
    enum Action: Equatable { case save(MyData.Alcohol), explain }

    /// VoiceOver's hint on Dismiss; the iPhone's alone, as the web's button has none.
    var hint: String { drinks ? "Asks whether you still drink alcohol" : "Asks whether you drink alcohol" }
}

/// A suggestion's title and its whole description; a tap opens everything else the web shows:
/// ingredients, guideline tags, the reason and the references.
private struct SuggestionRow: View {
    let suggestion: Suggestion
    let showsIcon: Bool
    /// Shown as a Dismiss button under the text when set.
    let dismiss: AlcoholDismiss?
    @State private var expanded = false
    /// Dismiss's question and "I still drink"'s line, changed only through `send`.
    @State private var dismissFlow = AlcoholDismissFlow.idle
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Takes the next Dismiss state; a chosen answer goes to the dialog's own save.
    private func send(_ event: AlcoholDismissFlow.Event, save: ((MyData.Alcohol) -> Void)? = nil) {
        let next = AlcoholDismissFlow.transition(dismissFlow, event)
        dismissFlow = next.state
        if let answer = next.saves { save?(answer) }
    }

    /// A quiet mark that the card cites sources (App Review 1.4.1), shown closed and open so nothing reflows.
    @ViewBuilder
    private var sourcesMark: some View {
        if suggestion.hasSources {
            Text("Sources").font(.caption).foregroundStyle(.secondary).fixedSize()
                .accessibilityLabel("Has sources")
                .accessibilityIdentifier("plan.sourcesMark")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button {
                withAnimation(.spring(duration: 0.35, bounce: 0.2)) { expanded.toggle() }
            } label: {
                HStack(alignment: .top, spacing: 14) {
                    if showsIcon { CategoryIcon(category: suggestion.category) }
                    VStack(alignment: .leading, spacing: 6) {
                        // Only the title shares its line with the chevron (and the Sources mark), so the summary keeps the full width.
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(suggestion.title)
                                .font(.headline)
                                .foregroundStyle(.primary)
                                // Its full height in a scrolling list, never clipped at the card's foot (Brad 2026-12-10).
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if !typeSize.isAccessibilitySize { sourcesMark }
                            if suggestion.hasDetails {
                                Image(systemName: "chevron.down")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.tertiary)
                                    .rotationEffect(.degrees(expanded ? 180 : 0))
                            }
                        }
                        // The whole description, open or closed: a cut line could drop its qualification (US-73 AC18).
                        // In the primary ink, as reading text (US-73 AC20).
                        Text(suggestion.description)
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                            .fixedSize(horizontal: false, vertical: true)
                        // At accessibility sizes the mark goes under the summary, so the title keeps its width.
                        if typeSize.isAccessibilitySize { sourcesMark }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            // Nothing more to open: the whole text shows and the row is not a button.
            .disabled(!suggestion.hasDetails)
            .sensoryFeedback(.selection, trigger: expanded)
            .accessibilityHint(expanded ? "Collapses the details" : "Shows the details")
            .accessibilityIdentifier("plan.suggestion")

            if let product = suggestion.usProduct {
                USProductBlock(block: product)
                    .padding(.leading, showsIcon ? 54 : 0)
            }

            if let dismiss {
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
                    .padding(.leading, showsIcon ? 54 : 0)
                    .accessibilityHint(dismiss.question.hint)
                    .accessibilityIdentifier("plan.dismissAlcohol")
            }

            if expanded {
                SuggestionDetails(suggestion: suggestion)
                    .padding(.leading, showsIcon ? 54 : 0)
                    // Fades in below the text, never sliding up over the card being read.
                    .transition(.opacity)
            }
        }
        .padding(16)
        // The rows below slide while this one grows: clipped to its own frame, the
        // opened text is revealed, never drawn over the next suggestion.
        .clipped()
    }
}

/// Dr Brad's product for a supplement card (US-61), the engine's words and link: a quiet
/// inset under the card's text, its link opening the product page in the browser, as every
/// link in the plan does.
private struct USProductBlock: View {
    let block: USProduct

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(block.line)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            // The web's wording, "MicroVitamin+ ↗" (Brad 2026-11-01).
            Link("\(block.name) ↗", destination: block.url)
                .font(.footnote.weight(.medium))
                .accessibilityLabel(block.name)
                .accessibilityHint("Opens in your browser")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("plan.usProduct")
    }
}

/// The parts of a suggestion behind the tap. Links open in the browser.
struct SuggestionDetails: View {
    let suggestion: Suggestion

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let link = suggestion.link {
                // The web links the title; a tap on the title here opens the card, so the link sits inside.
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
            EvidenceDetails(reason: suggestion.reason, guidelines: suggestion.guidelines ?? [], references: suggestion.references ?? [],
                            heading: PlanCardWords.why)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The evidence behind a suggestion, as the web shows it: guideline
/// tags, the reason, then the references, which open in the browser.
struct EvidenceDetails: View {
    let reason: String?
    let guidelines: [String]
    let references: [Suggestion.Reference]
    /// Over the reason, when the screen around it does not already say what it is.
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
                // Each link a full-width target at least 44 points tall, so the next one is never hit by mistake (US-73 AC21).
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

/// Guideline tags as small capsules that wrap onto new lines.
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

/// A small dot before an ingredient.
private struct BulletLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            configuration.icon.font(.system(size: 5)).foregroundStyle(.secondary)
            configuration.title
        }
    }
}

/// The plan card's words, the web's (US-60 AC9): a copy of packages/health-core/src/plan-card-words.ts,
/// pinned to it by ios/engine/plan-card-words.test.ts.
enum PlanCardWords {
    static let why = "Why this suggestion?"
    static let priority = ["urgent": "Urgent", "attention": "Next step"]
}

/// The badge on a grouped card when it holds something above "info": "attention" (the record plan holds no urgent card, US-77 AC15).
private struct PriorityBadge: View {
    let priority: String

    var body: some View {
        if let label = PlanCardWords.priority[priority] {
            StatusCapsule(label: label, tone: priority)
        }
    }
}

/// The category's symbol on a tinted square.
struct CategoryIcon: View {
    let category: String

    var body: some View {
        let (symbol, tint) = Self.style(for: category)
        Image(systemName: symbol)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: 40, height: 40)
            .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .accessibilityHidden(true)
    }

    static func style(for category: String) -> (symbol: String, tint: Color) {
        switch category {
        case "nutrition": ("fork.knife", .green)
        case "exercise": ("figure.run", .orange)
        case "bloodwork": ("drop.fill", .red)
        case "blood_pressure": ("heart.fill", .pink)
        case "sleep": ("moon.zzz.fill", .indigo)
        case "medication": ("pills.fill", .teal)
        case "screening": ("stethoscope", .blue)
        case "supplements": ("leaf.fill", .mint)
        case "skin": ("sun.max.fill", .yellow)
        default: ("sparkles", .purple)
        }
    }
}

/// A gentle press: the row sinks a little under the finger.
struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.spring(duration: 0.25), value: configuration.isPressed)
    }
}
