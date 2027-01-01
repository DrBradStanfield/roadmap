import SwiftUI

struct WelcomeStory: View {
    // The engine's starting units for this phone, or nil if unknown.
    var regionUnits: @MainActor () async -> String? = { nil }
    // VoiceOver and the fallback for small screens must both say where data lives.
    static let summary = "Add your numbers: Apple Health and lab reports can fill them in. Keep your health record in one place, with general information from published guidelines. Your data stays yours: on this iPhone or in your own Dropbox or Google Drive, never on our servers."
    // Every scene must fit this height in full.
    static let height = 236.0
    // Measure both unit systems because the engine can replace the locale's guess.
    static var needs: some View {
        ZStack { NumbersScene(still: true, us: true); NumbersScene(still: true, us: false); PlanScene(still: true); PrivateScene(still: true) }.fixedSize()
    }
    @State private var scene = 0
    @State private var us = Locale.current.measurementSystem == .us
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            switch scene {
            case 0: NumbersScene(us: us).transition(move)
            case 1: PlanScene().transition(move)
            default: PrivateScene().transition(move)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .frame(height: Self.height)
        .background(
            LinearGradient(colors: [Color.accentColor.opacity(0.10), Color.accentColor.opacity(0.03)], startPoint: .top, endPoint: .bottom),
            in: RoundedRectangle(cornerRadius: 24, style: .continuous)
        )
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.summary)
        .task { us = Self.usUnits(engine: await regionUnits(), guess: us) }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(reduceMotion ? 4.5 : 3.6))
                withAnimation(.smooth(duration: 0.5)) { scene = (scene + 1) % 3 }
            }
        }
    }

    static func usUnits(engine: String?, guess: Bool) -> Bool {
        switch engine {
        case "conventional": true
        case "si": false
        default: guess
        }
    }

    private var move: AnyTransition {
        reduceMotion ? .opacity : .asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity),
                                              removal: .move(edge: .leading).combined(with: .opacity))
    }
}

private struct Heading: View {
    let title: String
    let symbol: String
    var bounce = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Label(title, systemImage: symbol)
            .font(.headline)
            .foregroundStyle(.tint)
            .symbolEffect(.bounce, value: reduceMotion ? 0 : bounce)
    }
}

private struct NumbersScene: View {
    @Environment(\.phoneWords) private var phoneWords
    var still = false
    let us: Bool
    @State private var shown = 0
    @ScaledMetric(relativeTo: .subheadline) private var iconWidth = 22.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var rows: [WelcomeStory.Sample.Row] { WelcomeStory.Sample.rows(us: us) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Heading(title: phoneWords.welcome.numbers, symbol: "list.bullet.clipboard", bounce: shown)
            ForEach(rows.indices, id: \.self) { index in
                if still || index < shown {
                    let row = rows[index]
                    HStack(spacing: 10) {
                        row.symbol.foregroundStyle(row.tint.softInDark).frame(width: iconWidth)
                        Text(row.label).font(.subheadline)
                        Spacer()
                        Text(row.value).font(.subheadline.weight(.semibold)).monospacedDigit()
                        Text(row.unit).font(.caption).foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .plate(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .transition(.scale(scale: 0.85, anchor: .top).combined(with: .opacity))
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .task { if !still { await reveal($shown, count: rows.count, at: reduceMotion) } }
    }
}

private struct PlanScene: View {
    @Environment(\.phoneWords) private var phoneWords
    var still = false
    @State private var shown = 0
    @ScaledMetric(relativeTo: .subheadline) private var iconWidth = 22.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let steps: [(HealthSymbol, Color, String)] = [("heart.fill", .red, "Blood pressure"), (.artery, .cholesterol, "Cholesterol"), ("scalemass.fill", .purple, "Weight")]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Heading(title: phoneWords.welcome.record, symbol: "sparkles", bounce: shown)
            ForEach(steps.indices, id: \.self) { index in
                if still || index < shown {
                    let step = steps[index]
                    HStack(spacing: 10) {
                        step.0.foregroundStyle(step.1.softInDark).frame(width: iconWidth)
                        Text(step.2).font(.subheadline.weight(.medium))
                        Spacer()
                        Text(phoneWords.welcome.recorded).font(.caption).foregroundStyle(.secondary)
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .plate(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .task { if !still { await reveal($shown, count: steps.count, at: reduceMotion, first: 0.45) } }
    }
}

private struct PrivateScene: View {
    var still = false
    @State private var locked: Bool
    @State private var linked: Bool

    init(still: Bool = false) {
        self.still = still
        _locked = State(initialValue: still)
        _linked = State(initialValue: still)
    }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Heading(title: "Your data stays yours", symbol: "lock.shield")
                .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 0) {
                place("iphone", "This iPhone")
                Capsule()
                    .fill(Color.accentColor.opacity(0.5))
                    .frame(width: linked ? 60 : 0, height: 3)
                    .frame(width: 60)
                place("icloud.fill", "Dropbox or Google Drive")
            }
            .frame(maxWidth: .infinity)
            Label("Never on our servers", systemImage: locked ? "lock.fill" : "lock.open.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.tint)
                .contentTransition(.symbolEffect(.replace))
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .plate(Capsule())
                .scaleEffect(locked ? 1 : 0.92)
                .frame(maxWidth: .infinity)
        }
        .padding(20)
        .task {
            if still { return }
            if reduceMotion {
                linked = true
                locked = true
                return
            }
            try? await Task.sleep(for: .seconds(0.4))
            withAnimation(.easeInOut(duration: 0.6)) { linked = true }
            try? await Task.sleep(for: .seconds(0.7))
            withAnimation(.spring(duration: 0.4, bounce: 0.5)) { locked = true }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: locked) { _, new in new && !reduceMotion && !still }
    }

    private func place(_ symbol: String, _ name: String) -> some View {
        VStack(spacing: 6) {
            Image(systemName: symbol)
                .font(.system(size: 30))
                .foregroundStyle(.tint)
                .frame(width: 58, height: 58)
                .plate(RoundedRectangle(cornerRadius: 16, style: .continuous))
            Text(name).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(width: 110)
        }
    }
}

private extension View {
    func plate(_ shape: some Shape) -> some View {
        background(Color(uiColor: .secondarySystemGroupedBackground), in: shape)
            .shadow(color: .black.opacity(0.06), radius: 6, y: 2)
    }
}

@MainActor
private func reveal(_ shown: Binding<Int>, count: Int, at reduceMotion: Bool, first: Double = 0.2) async {
    if reduceMotion {
        shown.wrappedValue = count
        return
    }
    try? await Task.sleep(for: .seconds(first))
    for index in 1...count {
        withAnimation(.spring(duration: 0.45, bounce: 0.3)) { shown.wrappedValue = index }
        try? await Task.sleep(for: .seconds(0.4))
    }
}

extension WelcomeStory {
    enum Sample {
        struct Row {
            let symbol: HealthSymbol
            let tint: Color
            let label: String
            let value: String
            let unit: String
        }

        static func rows(us: Bool) -> [Row] {
            [
                Row(symbol: "scalemass.fill", tint: .purple, label: "Weight", value: us ? "164" : "74.2", unit: us ? "lb" : "kg"),
                Row(symbol: "heart.fill", tint: .red, label: "Blood pressure", value: "124/80", unit: "mmHg"),
                Row(symbol: .artery, tint: .cholesterol, label: "LDL", value: us ? "112" : "2.9", unit: us ? "mg/dL" : "mmol/L"),
            ]
        }
    }
}

#Preview { WelcomeStory().padding() }
