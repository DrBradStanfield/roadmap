import SwiftUI

struct OnboardingView: View {
    @Environment(\.phoneWords) private var phoneWords
    let store: RecordStore
    let health: AppleHealthSync
    let onlyMissing: Bool
    /// Keeps the record's units and leaves out the Apple Health page (US-72 AC10a).
    let afterErase: Bool
    let finish: () -> Void

    init(store: RecordStore, health: AppleHealthSync, onlyMissing: Bool, afterErase: Bool, finish: @escaping () -> Void) {
        self.store = store
        self.health = health
        self.onlyMissing = onlyMissing
        self.afterErase = afterErase
        self.finish = finish
    }

    /// Whether the Apple Health screen was answered, regardless of access granted.
    @AppStorage("onboardingHealthAsked") var healthAsked = false
    @State var mode = OnboardingFlow.Mode.starting
    @State var answers = Answers()
    /// Keep only Apple Health step names across launches, never the answers here.
    @AppStorage("onboardingFromHealth") var fromHealthNames = ""
    @State var fromHealth: Set<OnboardingStep> = []
    @State var plan = OnboardingPlan.plain
    /// Continuing with a weight over a year old saves it as today’s weight.
    var staleWeight: Bool { plan.fromHealth.contains(.weight) && !plan.supplied.contains(.weight) }
    @FocusState var focus: Field?
    @Environment(\.dynamicTypeSize) private var typeSize
    private var message: String? { mode.save?.message }
    private var busy: Bool { mode.save?.busy ?? true }

    var profile: MyData.Profile? { store.myData?.profile }
    /// Weight’s own units may differ from the record’s units for height.
    func recordUnits(_ step: OnboardingStep) -> String {
        step == .weight ? store.units(for: "weight") : store.myData?.unitSystem ?? "si"
    }
    var weightRow: MyData.Row? { store.myData?.vitals.first { $0.metric == "weight" } }

    var body: some View {
        NavigationStack {
            Group {
                if let step = mode.step {
                    page(step)
                        .disabled(busy)
                        .id(step)
                        .transition(.asymmetric(insertion: .move(edge: .trailing), removal: .move(edge: .leading)).combined(with: .opacity))
                } else if mode == .starting {
                    ProgressView()
                }
            }
            // NavigationStack paints its own background over the cover, so set the launch colour again.
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(.systemGroupedBackground), ignoresSafeAreaEdges: .all)
            .toolbar {
                if let page = mode.page, let back = previous(page) {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(phoneWords.questions.back, systemImage: "chevron.left") { send(.moved(back)) }
                            .disabled(busy)
                            .accessibilityIdentifier("onboarding.back")
                    }
                }
            }
        }
        .interactiveDismissDisabled()
        .task { await begin() }
        .onChange(of: fromHealth) { fromHealthNames = OnboardingSteps.encode(fromHealth) }
        .onChange(of: planAsk) { Task { await replan() } }
        .onDisappear { if mode.pinned { store.unpinScreen() } }
        .confirmationDialog("Today already has a weight", isPresented: Binding(get: { mode.save?.held != nil }, set: { if !$0 { send(.declined) } }),
                            titleVisibility: .visible, presenting: mode.save?.held) { replace in
            Button("Replace it") { send(.confirmed(replace)) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Replace today's weight with this one? The old value stays in your history, marked as replaced.")
        }
        .sensoryFeedback(.selection, trigger: mode.step) { _, step in step != nil }
    }

    @ViewBuilder private func page(_ step: OnboardingStep) -> some View {
        switch step {
        case .health:
            Self.healthPage(connecting: mode.save == nil, labResults: health.offersHealthRecords) { send(.allowTapped) }
        case .sex:
            OnboardingPage(symbol: "person.fill", tint: .accentColor, title: "What is your sex?",
                 detail: "Screening and your protein amount depend on it.", progress: step, fromHealth: fromHealth.contains(.sex), message: message) {
                let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 12)) : AnyLayout(HStackLayout(spacing: 12))
                layout {
                    choice(MyData.sexLabel("female"), value: "female")
                    choice(MyData.sexLabel("male"), value: "male")
                }
            }
        case .birth:
            OnboardingPage(symbol: "calendar", tint: .orange, title: "When were you born?",
                 detail: "Your age decides which checks you're due for, like bowel and breast cancer screening and bone density (DEXA) scans. We never ask for the day.",
                 progress: step, fromHealth: fromHealth.contains(.birth), message: message ?? answers.birthFault(stored: profile)) {
                HStack(spacing: 0) {
                    Picker(phoneWords.questions.month, selection: $answers.birthMonth) {
                        if answers.birthMonth == nil { Text(phoneWords.questions.month).foregroundStyle(.secondary).tag(Int?.none) }
                        ForEach(DayText.birthMonths(year: answers.birthYear ?? 0, now: .now), id: \.self) { Text(DayText.monthName($0)).tag(Optional($0)) }
                    }
                    Picker(phoneWords.questions.year, selection: $answers.birthYear) {
                        ForEach(Self.birthYears, id: \.self) { year in
                            if answers.birthYear == nil, year == Self.middleYear { Text(phoneWords.questions.year).foregroundStyle(.secondary).tag(Int?.none) }
                            Text(String(year)).tag(Optional(year))
                        }
                    }
                }
                .pickerStyle(.wheel)
                .onChange(of: [answers.birthMonth, answers.birthYear]) {
                    if let month = answers.birthMonth, let year = answers.birthYear {
                        answers.birthMonth = min(month, DayText.latestBirthMonth(year: year, now: .now))
                    }
                }
            } actions: {
                Self.primary("Continue", id: "onboarding.continue") { send(.tapped) }.disabled(!answers.birthAnswered)
            }
        case .height:
            OnboardingPage(symbol: "ruler", tint: .teal, title: "How tall are you?",
                 detail: "Height sets your healthy weight range.", progress: step, fromHealth: fromHealth.contains(.height), message: message ?? answers.height.question) {
                withUnits(.height) {
                    if answers.height.us {
                        numberField(.feet)
                        numberField(.inches)
                    } else {
                        numberField(.height)
                    }
                }
            } actions: {
                Self.primary("Continue", id: "onboarding.continue") { send(.tapped) }
                    .disabled(answers.height.value == nil)
            }
        case .weight:
            OnboardingPage(symbol: "scalemass.fill", tint: .indigo, title: "What do you weigh?",
                 detail: "Weight gives your BMI.", progress: step, fromHealth: fromHealth.contains(.weight), message: message ?? answers.weight.question) {
                withUnits(.weight) {
                    numberField(.weight)
                }
            } actions: {
                Self.primary("Continue", id: "onboarding.continue") { send(.tapped) }
                    .disabled(answers.weight.value == nil)
            }
        case .review:
            OnboardingPage(symbol: "heart.fill", tint: .pink, title: "From Apple Health",
                 detail: "Check these are right. Tap Edit to change one.", progress: nil) {
                let lines = summaryLines
                VStack(spacing: 0) {
                    ForEach(lines, id: \.step) { line in
                        if line.step != lines.first?.step { Divider() }
                        LabelValue.layout(typeSize).callAsFunction {
                            Text(line.text).font(.title3).accessibilityLabel(line.spoken)
                            Spacer(minLength: 0)
                            Button(phoneWords.common.edit) { send(.moved(.init(step: line.step, fromSummary: true))) }
                                .accessibilityLabel("Edit \(line.step.name)")
                                .accessibilityIdentifier("onboarding.edit.\(line.step)")
                        }
                        .padding(.vertical, 12)
                    }
                }
                .padding(.horizontal, 16)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            } actions: {
                Self.primary("Continue", id: "onboarding.continue") { send(.reviewAccepted) }
            }
        }
    }

    /// The unit switch is for entry only; it never writes the record's units.
    private func withUnits<Fields: View>(_ step: OnboardingStep, @ViewBuilder fields: () -> Fields) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 16)) : AnyLayout(HStackLayout(spacing: 12))
        let names = Self.unitNames[step]!
        return layout {
            HStack(spacing: 8) { fields() }
            Picker(phoneWords.common.units, selection: Binding(get: { answer(step).us }, set: { chooseUnits(us: $0, on: step) })) {
                Text(names.metric).tag(false)
                Text(names.us).tag(true)
            }
            .pickerStyle(.segmented)
            .fixedSize()
            .accessibilityIdentifier("onboarding.\(step)Units")
        }
        .onAppear { focus = firstField(step) }
    }

    private func numberField(_ field: Field) -> some View {
        let (label, unit, kind): (String, String?, TypedNumber) = switch field {
        case .height: ("Height in centimetres", nil, .value)
        case .feet: ("Feet", "ft", Self.wholeFeet)
        case .inches: ("Inches", "in", Self.wholeInches)
        case .weight: (answers.weight.us ? "Weight in pounds" : "Weight in kilograms", nil, .value)
        }
        return BigNumberField(placeholder: "0", text: typed(field), unit: unit, kind: kind, focus: $focus, field: field,
                              label: label, id: "onboarding.\(field.rawValue)")
            .multilineTextAlignment(.center)
            .padding(.vertical, 8)
            .padding(.horizontal, 12)
            .background(Color(.secondarySystemFill), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    /// Only typing should reach the setter. It marks the answer edited.
    private func typed(_ field: Field) -> Binding<String> {
        let path: WritableKeyPath<TypedAnswer, String> = switch field {
        case .height, .weight: \.text
        case .feet: \.feet
        case .inches: \.inches
        }
        let answer: WritableKeyPath<Answers, TypedAnswer> = field == .weight ? \.weight : \.height
        return Binding(get: { answers[keyPath: answer][keyPath: path] }, set: { text in
            guard text != answers[keyPath: answer][keyPath: path] else { return }
            answers[keyPath: answer][keyPath: path] = text
            answers[keyPath: answer].edited = true
            send(.wordsStale)
        })
    }

    func answer(_ step: OnboardingStep) -> TypedAnswer { step == .weight ? answers.weight : answers.height }

    func firstField(_ step: OnboardingStep) -> Field {
        step == .weight ? .weight : answers.height.us ? .feet : .height
    }

    private func choice(_ label: String, value: String) -> some View {
        let selected = answers.sex == value
        let shape = RoundedRectangle(cornerRadius: 18, style: .continuous)
        return Button { if !busy { answers.sex = value }; send(.tapped) } label: {
            Text(label)
                .font(.title3.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 64)
                .foregroundStyle(selected ? Color.onAccent : Color.primary)
                .background(selected ? Color.accentColor : Color(.secondarySystemGroupedBackground), in: shape)
                .contentShape(shape)
        }
        .buttonStyle(.plain)
        .animation(.snappy, value: selected)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("onboarding.\(value)")
    }

    static func primary(_ title: String, id: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.accent)
            .accessibilityIdentifier(id)
    }

    private static let birthYears = DayText.birthYears(now: .now)
    /// The year wheel's blank row sits here, so most people turn it only a little.
    private static let middleYear = DayText.gregorian.component(.year, from: .now) - 40

    private static let wholeFeet = TypedNumber(whole: 1, decimals: 0)
    private static let wholeInches = TypedNumber(whole: 2, decimals: 0)

    private static let unitNames: [OnboardingStep: (metric: String, us: String)] = [.height: ("cm", "ft in"), .weight: ("kg", "lb")]

    struct Answers: Equatable {
        var sex: String?
        var birthYear: Int?
        var birthMonth: Int?
        var height = TypedAnswer(metric: "height")
        var weight = TypedAnswer(metric: "weight")
        var birthAnswered: Bool { birthYear != nil && birthMonth != nil }

        func birthFault(stored profile: MyData.Profile?, now: Date = .now) -> String? {
            birthAnswered ? nil : profile.flatMap { OnboardingSteps.birthFault($0, now: now) }
        }

        /// Never offer an erased sex or birth for one-tap saving after the record changes.
        mutating func forget(whatIsNotIn profile: MyData.Profile?) {
            if profile?.sex == nil { sex = nil }
            if !(profile.map { OnboardingSteps.birthKept($0) } ?? false) { (birthYear, birthMonth) = (nil, nil) }
        }
    }

    enum Field: String { case height, feet, inches, weight }
}
