import SwiftUI

struct ValueRow: View {
    @Environment(\.phoneWords) private var phoneWords
    let label: String
    let value: String?
    let unit: String
    /// YYYY-MM-DD.
    let day: String?
    /// Printed range or BMI shown under the label before the date.
    var target: String?
    /// Previous value in the same units.
    var previous: String?
    var feetInches: MyData.FeetInches?
    // US height as printed by the engine.
    var heightText: String?
    var trend: [Double] = []
    var tint: Color = .blue
    var card = false
    /// Section's widest reading, used to align value columns.
    var column: Column?
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.legibilityWeight) private var weight
    @ScaledMetric(relativeTo: .body) private var trendWidth = 56.0
    @State private var name = NameBox()
    // Counts value changes in the same unit.
    @State private var bounces = 0
    @State private var shownUnit: String?

    var body: some View {
        Group {
            if card, let value { cardBody(value) } else { rowBody }
        }
        .animation(.snappy, value: value)
        .onChange(of: value) {
            if shownUnit == nil || shownUnit == unit { bounces += 1 }
            shownUnit = unit
        }
        .onAppear { shownUnit = unit }
        .contentShape(Rectangle())
    }

    private func cardBody(_ value: String) -> some View {
        CardShell(label: label, when: day.map { DayText.when(day: $0, now: .now, calendar: .autoupdatingCurrent, words: phoneWords) }) {
            cardValue(value)
        } picture: { size in
            Sparkline(points: trend, tint: tint, size: size)
        }
    }

    func cardValue(_ value: String) -> CardValue {
        CardValue(value: value, unit: unit, previous: previous, bounces: bounces, spoken: spokenLabel(value, previous: previous))
    }

    private var rowBody: some View {
        let stacked = !textSize.isAccessibilitySize
        return Group {
            if stacked, textSize > .large, trend.count >= 2 {
                ViewThatFits(in: .horizontal) {
                    rowLayout(stacked: true, showsTrend: true, wordRoom: Self.longestWord(label, font: Self.bodyFont(textSize, weight)))
                    rowLayout(stacked: true, showsTrend: false, wordRoom: nil)
                }
            } else {
                rowLayout(stacked: stacked, showsTrend: true, wordRoom: nil)
            }
        }
    }

    // wordRoom is the widest word so ViewThatFits allows wrapping between words.
    private func rowLayout(stacked: Bool, showsTrend: Bool, wordRoom: CGFloat?) -> some View {
        LabelValue.layout(textSize).callAsFunction {
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                let meta = [target, day.map { DayText.monthYear($0) }].compactMap { $0 }
                if !meta.isEmpty {
                    ViewThatFits(in: .horizontal) {
                        Text(meta.joined(separator: " · "))
                        VStack(alignment: .leading, spacing: 0) { ForEach(meta, id: \.self) { Text($0) } }
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
            }
            .background(alignment: Alignment(horizontal: .leading, vertical: .firstTextBaseline)) { Self.mark { name.firstBaseline = $0 } }
            .background(alignment: Alignment(horizontal: .leading, vertical: .lastTextBaseline)) { Self.mark { name.lastBaseline = $0 } }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { name.height = $0 }
            .coordinateSpace(.named(NameBox.space))
            .frame(idealWidth: wordRoom, maxWidth: wordRoom.map { _ in .infinity }, alignment: .leading)
            Spacer(minLength: 0)
            HStack(alignment: stacked ? .center : .firstTextBaseline, spacing: 12) {
                if showsTrend {
                    Sparkline(points: trend, tint: tint, size: Self.trendSize(width: trendWidth, nameHeight: name.height > 0 ? name.height : nil, textSize: textSize),
                              band: stacked ? Self.trendBand(capTop: name.firstBaseline - Self.bodyFont(textSize, weight).capHeight, baseline: name.lastBaseline, width: trendWidth) : nil)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                }
                ZStack(alignment: .trailing) {
                    if stacked, let column {
                        Group {
                            if let value = column.value { reading(value, column.unit, previous: column.previous, stacked: true) }
                            if let height = column.feetInches { reading(height.text, "", feetInches: height, stacked: true) }
                            if column.add { reading(nil, "", stacked: true) }
                        }
                        .hidden()
                        .accessibilityHidden(true)
                    }
                    reading(value, unit, previous: previous, feetInches: feetInches, stacked: stacked)
                }
            }
        }
    }

    struct Column {
        // Zeroes stand in for the longest readings in monospaced digits.
        let value: String?
        let previous: String?
        let unit: String
        // True if any row needs room for Add.
        let add: Bool
        let feetInches: MyData.FeetInches?

        init(_ readings: [(value: String?, previous: String?, unit: String, feetInches: MyData.FeetInches?)]) {
            let shown = readings.filter { $0.value != nil }
            let plain = shown.filter { $0.feetInches == nil }
            let zeros = { (texts: [String]) in texts.map(\.count).max().map { String(repeating: "0", count: $0) } }
            value = zeros(plain.compactMap(\.value))
            previous = zeros(plain.compactMap(\.previous))
            unit = plain.map(\.unit).max { $0.count < $1.count } ?? ""
            feetInches = shown.compactMap(\.feetInches).max { $0.text.count < $1.text.count }
            add = readings.contains { $0.value == nil }
        }
    }

    @ViewBuilder
    private func reading(_ value: String?, _ unit: String, previous: String? = nil, feetInches: MyData.FeetInches? = nil, stacked: Bool) -> some View {
        if let value {
            let parts = feetInches.map { Self.heightParts($0, text: heightText) } ?? [(value, unit, value)]
            // At accessibility sizes a unit beside the reading can split across lines.
            let under = feetInches == nil
            let pair = under ? AnyLayout(VStackLayout(alignment: stacked ? .trailing : .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 4))
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                ForEach(parts.indices, id: \.self) { index in
                    pair {
                        HStack(alignment: .firstTextBaseline, spacing: 0) {
                            Text(parts[index].0)
                                .font(.body.weight(.semibold))
                                .foregroundStyle(.primary)
                                .monospacedDigit()
                                .contentTransition(.numericText())
                                .modifier(Bounce(trigger: bounces, anchor: .trailing))
                            if let previous {
                                Text(" (\(previous))").font(.footnote).foregroundStyle(.secondary).monospacedDigit()
                            }
                        }
                        // At large text sizes a number can split across lines.
                        .fixedSize()
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(spokenLabel(parts[index].2, previous: previous))
                        if feetInches == nil {
                            Text(parts[index].1).font(stacked ? .caption : .subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .fixedSize(horizontal: stacked, vertical: false)
        } else {
            Text(phoneWords.common.add).foregroundStyle(Color.accentColor).accessibilityLabel("No value yet, add one")
        }
    }
}

extension ValueRow {
    nonisolated static func trendSize(width: CGFloat, nameHeight: CGFloat?, textSize: DynamicTypeSize) -> CGSize {
        if textSize.isAccessibilitySize { return CGSize(width: 44, height: 18) }
        return CGSize(width: width, height: nameHeight ?? width * 18 / 44)
    }

    nonisolated static func trendBand(capTop: CGFloat, baseline: CGFloat, width: CGFloat) -> ClosedRange<CGFloat>? {
        // Baselines arrive one at a time. Allow 2 pt of padding on each side.
        guard baseline - capTop > 4 else { return nil }
        let height = min(baseline - capTop, 0.8 * width)
        let top = capTop + (baseline - capTop - height) / 2
        return top...top + height
    }

    static func bodyFont(_ size: DynamicTypeSize, _ weight: LegibilityWeight?) -> UIFont {
        UIFont.preferredFont(forTextStyle: .body, compatibleWith: UITraitCollection {
            $0.preferredContentSizeCategory = UIContentSizeCategory(size)
            $0.legibilityWeight = weight == .bold ? .bold : .regular
        })
    }

    static func longestWord(_ label: String, font: UIFont) -> CGFloat {
        // A line can break after a hyphen.
        let words = label.replacingOccurrences(of: "-", with: "- ").split(separator: " ")
        return ceil(words.map { (String($0) as NSString).size(withAttributes: [.font: font]).width }.max() ?? 0)
    }

    static func mark(_ read: @escaping (CGFloat) -> Void) -> some View {
        Color.clear.frame(width: 0, height: 0)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(NameBox.space)).minY } action: { read($0) }
    }

    struct NameBox: Equatable {
        static let space = "value-row-name"
        // Both baselines are measured from the top of the label block.
        var height: CGFloat = 0, firstBaseline: CGFloat = 0, lastBaseline: CGFloat = 0
    }

    /// Returns (shown, unit, spoken) parts for a US height.
    nonisolated static func heightParts(_ height: MyData.FeetInches, text: String?) -> [(String, String, String)] {
        [(text ?? height.text, "", height.text)]
    }

    func spokenLabel(_ value: String, previous: String?) -> String {
        Self.spoken(value, previous: previous, words: phoneWords)
    }

    nonisolated static func spoken(_ value: String, previous: String? = nil, words: ResolvedWords) -> String {
        [value, previous.map { words.history.previous.filled(["value": $0]) }].compactMap { $0 }.joined(separator: ", ")
    }
}

struct CardShell<Value: View, Picture: View>: View {
    let label: String
    let when: String?
    @ViewBuilder let value: Value
    @ViewBuilder let picture: (CGSize) -> Picture
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            LabelValue.layout(textSize).callAsFunction {
                Text(label).font(.subheadline.weight(.semibold))
                if !textSize.isAccessibilitySize { Spacer() }
                HStack {
                    if let when { Text(when).font(.footnote).foregroundStyle(.secondary) }
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        .accessibilityHidden(true)
                }
            }
            HStack(alignment: .bottom) {
                value
                Spacer(minLength: 12)
                if !textSize.isAccessibilitySize {
                    picture(CGSize(width: 110, height: 40)).accessibilityHidden(true)
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

struct CardValue: View {
    let value: String
    let unit: String
    var previous: String? = nil
    var bounces = 0
    // Include the previous reading here. VoiceOver skips its separate label.
    var spoken: String? = nil

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 4) { reading; earlier }
            VStack(alignment: .leading, spacing: 2) { reading; earlier }
            VStack(alignment: .leading, spacing: 2) { number; unitText; earlier }
        }
    }

    private var reading: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) { number; unitText }
    }

    private var number: some View {
        Text(value)
            .font(.system(.title, design: .rounded).weight(.semibold))
            .foregroundStyle(.primary)
            .accessibilityLabel(spoken ?? value)
            .monospacedDigit()
            .contentTransition(.numericText())
            .modifier(Bounce(trigger: bounces, anchor: .leading))
    }

    @ViewBuilder private var unitText: some View {
        if !unit.isEmpty { Text(unit).font(.subheadline.weight(.medium)).foregroundStyle(.secondary) }
    }

    @ViewBuilder private var earlier: some View {
        if let previous {
            Text("(\(previous))").font(.subheadline).foregroundStyle(.secondary).monospacedDigit().accessibilityHidden(true)
        }
    }
}

private struct Bounce: ViewModifier {
    let trigger: Int
    let anchor: UnitPoint
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        // The animator's Sendable closure cannot read the environment.
        let (still, anchor) = (reduceMotion, anchor)
        return content.keyframeAnimator(initialValue: 1.0, trigger: trigger) { content, scale in
            content.scaleEffect(still ? 1 : scale, anchor: anchor)
        } keyframes: { _ in
            SpringKeyframe(1.15, duration: 0.15, spring: .snappy)
            SpringKeyframe(1.0, spring: .bouncy)
        }
    }
}

enum LabelValue {
    static func layout(_ size: DynamicTypeSize) -> AnyLayout {
        size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .center))
    }
}

struct Sparkline: View {
    let points: [Double]
    let tint: Color
    var size = CGSize(width: 44, height: 18)
    // Vertical band in points. Nil uses the full height.
    var band: ClosedRange<CGFloat>? = nil

    var body: some View {
        if points.count >= 2 {
            Canvas { context, size in
                let (low, high) = Self.range(points)
                let (top, bottom) = (band?.lowerBound ?? 0, band?.upperBound ?? size.height)
                let pad = 2.0
                let spot = { (index: Int) in
                    CGPoint(x: pad + Double(index) / Double(self.points.count - 1) * (size.width - pad * 2),
                            y: bottom - pad - (self.points[index] - low) / (high - low) * (bottom - top - pad * 2))
                }
                var line = Path()
                line.move(to: spot(0))
                for index in points.indices.dropFirst() { line.addLine(to: spot(index)) }
                var area = line
                area.addLine(to: CGPoint(x: size.width - pad, y: bottom))
                area.addLine(to: CGPoint(x: pad, y: bottom))
                area.closeSubpath()
                context.fill(area, with: .linearGradient(Gradient(colors: [tint.opacity(0.125), tint.opacity(0)]),
                                                         startPoint: CGPoint(x: 0, y: top), endPoint: CGPoint(x: 0, y: bottom)))
                context.stroke(line, with: .color(tint), style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                let last = spot(points.count - 1)
                context.fill(Path(ellipseIn: CGRect(x: last.x - 2, y: last.y - 2, width: 4, height: 4)), with: .color(tint))
            }
            .frame(width: size.width, height: size.height)
            .accessibilityHidden(true)
        }
    }

    nonisolated static func range(_ points: [Double]) -> (low: Double, high: Double) {
        let low = points.min()!, high = points.max()!
        let wide = max(high - low, 0.1 * abs(points.last!))
        let span = wide == 0 ? 1 : wide
        let middle = (low + high) / 2
        return (middle - span / 2, middle + span / 2)
    }
}
