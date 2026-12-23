import Foundation

/// Band bounds are in mL/kg/min: inclusive `from` (nil for Low) to exclusive `below` (nil for High).
/// The app keeps no cut-point rules or band labels of its own.
extension Vo2MaxBand {
    enum Key: String, Decodable { case low, belowAverage, aboveAverage, high }
}

/// The engine sends display-only bands low to high for the person's sex and age today.
/// VO2 max readings never go into the engine.
extension Vo2MaxBands {
    var present: [Vo2MaxBand] { bands }

    /// Rounds to one decimal for display, plotting and banding so a value never
    /// shows on one side of a cut-point and lands in the other band.
    static func shown(_ value: Double) -> Double { (value * 10).rounded(.toNearestOrEven) / 10 }

    func band(_ value: Double) -> Vo2MaxBand? {
        let shown = Self.shown(value)
        return present.first { $0.below.map { shown < $0 } ?? true }
    }

    struct Position {
        let band: Vo2MaxBand
        let index: Int
        let fraction: Double
        let count: Int
    }

    func position(_ value: Double) -> Position? {
        guard let band = band(value), let index = bands.firstIndex(of: band) else { return nil }
        let span = band.from == nil ? index + 1 : band.below == nil ? index - 1 : index
        guard bands.indices.contains(span), let low = bands[span].from, let high = bands[span].below,
              high > low else { return nil }
        let width = high - low
        let bottom = band.from ?? (low - width)
        let fraction = min(1, max(0, (Self.shown(value) - bottom) / width))
        return Position(band: band, index: index, fraction: fraction, count: bands.count)
    }

    var title: String { "\(sex == "male" ? "men" : "women") aged \(fromAge) to \(toAge)" }

    func range(_ band: Vo2MaxBand) -> String {
        let text = { LiveMetric.vo2Max.text($0) }
        return switch (band.from, band.below) {
        case let (nil, below?): "Below \(text(below))"
        case let (from?, below?): "\(text(from)) to \(text(below - 0.1))"
        case let (from?, nil): "\(text(from)) and above"
        case (nil, nil): ""
        }
    }

    func spoken(_ band: Vo2MaxBand) -> String {
        let range = band.from == nil ? "below \(band.below.map(LiveMetric.vo2Max.text) ?? "")" : range(band)
        return "\(band.label), \(range) \(LiveMetric.vo2Max.spokenUnit)"
    }

    var cuts: [Double] { present.dropFirst().compactMap(\.from) }

    func yDomain(values: [Double]) -> ClosedRange<Double> {
        let (low, high) = (cuts.first ?? values.min() ?? 0, cuts.last ?? values.max() ?? 0)
        let pad = max(3, (high - low) / 4)
        return ((values + [low]).min()! - pad).rounded(.down)...((values + [high]).max()! + pad).rounded(.up)
    }

    func shade(_ band: Vo2MaxBand, in domain: ClosedRange<Double>) -> ClosedRange<Double> {
        (band.from ?? domain.lowerBound)...(band.below ?? domain.upperBound)
    }
}

/// Decodes malformed fields as nil so one bad field never blanks the tab.
struct Lenient<Value: Decodable & Sendable>: Decodable, Sendable {
    let value: Value?

    init(from decoder: Decoder) throws { value = try? Value(from: decoder) }
}

extension Lenient: Equatable where Value: Equatable {}
extension Lenient: Hashable where Value: Hashable {}

/// A save response must encode the decoded value directly, without a wrapper.
extension Lenient: Encodable where Value: Encodable {
    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(value)
    }
}
