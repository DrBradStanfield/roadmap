import SwiftUI

/// One card of the plan, its suggestions as rows with a hairline between them, as Nutrition's; one suggestion is a
/// card of one row. No card repeats an icon: its topic's heading carries it (owner's ruling 2026-12-21). The web's
/// twin: `PlanCardList` in widget-src/src/components/PlanCards.tsx.
struct PlanCardView: View {
    let card: PlanCard
    /// Opens "Do you drink alcohol?" (US-60); only the reduce-alcohol suggestion offers it.
    var askAboutAlcohol: AlcoholQuestion? = nil
    /// A row at the foot of the card, inside its ground (the missing-waist card's About row, which draws its own hairline).
    var footer: AnyView? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if card.suggestions.count > 1, !card.hidesHeading {
                CardHeading(title: card.category.replacingOccurrences(of: "_", with: " ").capitalized) {
                    PriorityBadge(priority: card.priority)
                }
            }
            CardRows(card.suggestions) { suggestion in
                SuggestionRow(suggestion: suggestion, dismiss: dismiss(for: suggestion))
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

/// A grouped card's heading row: the title, anything trailing (the priority badge); no icon, which the topic's heading
/// carries. Nutrition, Medications and every other grouped card draw it here.
struct CardHeading<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 12) {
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

/// A suggestion, closed to its title, the Sources mark and the chevron (owner's ruling 2026-12-21, US-73 AC18); a tap
/// opens its whole description, the details, then anything it carries (a supplement list's product card, Dismiss), and a
/// second tap closes it. Each row opens on its own. The plan's cards and the suggested supplement list (US-80) draw it.
struct SuggestionRow: View {
    let title: String
    /// One line under the closed title (a supplement list row's, US-80 AC8).
    var line: String?
    /// Whether the closed row says "Read before starting" (US-73 AC25).
    let caution: Bool
    /// The card it opens to; none for a product, which opens `extra` alone.
    let details: Suggestion?
    /// Shown as a Dismiss button at the foot of the opened card when set.
    var dismiss: AlcoholDismiss?
    /// Drawn under the details when opened (a product's card, an explainer's line).
    var extra: AnyView?
    @State private var expanded = false
    /// Dismiss's question and "I still drink"'s line, changed only through `send`.
    @State private var dismissFlow = AlcoholDismissFlow.idle
    @Environment(\.dynamicTypeSize) private var typeSize

    /// A plan card's suggestion: its own title, caution mark and details.
    init(suggestion: Suggestion, dismiss: AlcoholDismiss?) {
        (title, caution, details, self.dismiss) = (suggestion.title, suggestion.cautionLine != nil, suggestion, dismiss)
    }

    /// A row whose title, line and caution mark are given apart from the card it opens (a supplement list row, US-80).
    init(title: String, line: String? = nil, caution: Bool, details: Suggestion?, extra: AnyView? = nil) {
        (self.title, self.line, self.caution, self.details, self.extra) = (title, line, caution, details, extra)
    }

    /// Takes the next Dismiss state; a chosen answer goes to the dialog's own save.
    private func send(_ event: AlcoholDismissFlow.Event, save: ((MyData.Alcohol) -> Void)? = nil) {
        let next = AlcoholDismissFlow.transition(dismissFlow, event)
        dismissFlow = next.state
        if let answer = next.saves { save?(answer) }
    }

    /// A quiet mark that the card cites sources (App Review 1.4.1), shown closed and open so nothing reflows.
    @ViewBuilder
    private var sourcesMark: some View {
        if details?.hasSources == true {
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
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(title)
                            .font(.headline)
                            .foregroundStyle(.primary)
                            // Its full height in a scrolling list, never clipped at the card's foot (Brad 2026-12-10).
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if !typeSize.isAccessibilitySize { sourcesMark }
                        Image(systemName: "chevron.down")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.tertiary)
                            .rotationEffect(.degrees(expanded ? 180 : 0))
                            .accessibilityHidden(true)
                    }
                    if let line {
                        Text(line).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    // A closed card whose text holds a safety line says so under its title, inside the button's label (US-73 AC25).
                    if !expanded, caution {
                        Text(PlanCardWords.caution)
                            .font(.caption.weight(.medium))
                            // The app's amber tone, AA as small text in light and dark (Color.status).
                            .foregroundStyle(Color.status("info"))
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("plan.caution")
                    }
                    // At accessibility sizes the mark goes under the title, so the title keeps its width.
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

            if expanded {
                VStack(alignment: .leading, spacing: 12) {
                    if let details { SuggestionDetails(suggestion: details) }
                    extra
                    if let dismiss { dismissButton(dismiss) }
                }
                // Fades in below the title, never sliding up over the card being read.
                .transition(.opacity)
            }
        }
        .padding(16)
        // The rows below slide while this one grows: clipped to its own frame, the
        // opened text is revealed, never drawn over the next suggestion.
        .clipped()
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

/// What a suggestion's tap opens: its whole description, never cut, as a cut line could drop its qualification
/// (US-73 AC18), in the primary ink (AC20); then the link, ingredients and evidence. Links open in the browser.
struct SuggestionDetails: View {
    let suggestion: Suggestion

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !suggestion.description.isEmpty {
                Text(suggestion.description)
                    .font(.subheadline)
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
            }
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

extension Suggestion {
    /// The line a closed card shows under its title when the engine marks its text as holding a safety line (US-73 AC25);
    /// nil when the engine sends no mark, or one that does not read (an older engine).
    var cautionLine: String? { caution?.value == true ? PlanCardWords.caution : nil }
}

/// The plan card's words, the web's (US-60 AC9): a copy of packages/health-core/src/plan-card-words.ts,
/// pinned to it by ios/engine/plan-card-words.test.ts.
enum PlanCardWords {
    static let why = "Why this suggestion?"
    /// Under a closed card's title when its text holds a safety line (US-73 AC25, health-core card-cautions.ts CAUTION_WORDS).
    static let caution = "Read before starting"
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

/// A gentle press: the row sinks a little under the finger.
struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.spring(duration: 0.25), value: configuration.isPressed)
    }
}
