import Foundation

/// A VO2 max fitness band (US-56 AC8), as the engine sends it (AC16, health-core vo2max-bands.ts):
/// its name and its range in mL/kg/min, from its lower bound (nil for Low) to below the next
/// one's (nil for High). The app keeps no cut-point rule and no band word of its own.
struct Vo2MaxBand: Decodable, Hashable {
    enum Key: String, Decodable { case low, belowAverage, aboveAverage, high }
    let band: Key
    let label: String
    let from: Double?
    let below: Double?
}

/// The person's VO2 max bands (US-56 AC8, display only, AC1), served by the engine on My health
/// (`vo2Bands`, ios/engine/my-data.ts) for their sex and age today: the bands with room, low to
/// high, and the note under the legend. Only the bands come out of the engine: a VO2 max never
/// goes in. An engine before AC16 sends no bands, so the row reads as none and no bands show.
struct Vo2MaxBands: Decodable, Equatable {
    /// "male" or "female"
    let sex: String
    let fromAge: Int
    let toAge: Int
    /// The bands with room, low to high: Low first, High last.
    let present: [Vo2MaxBand]
    /// The sentence under the legend.
    let note: String

    private enum CodingKeys: String, CodingKey { case sex, fromAge, toAge, present = "bands", note }

    /// A value to one decimal: what the page shows, plots and places in a band, so a reading
    /// never shows on one side of a cut-point and is placed on the other.
    static func shown(_ value: Double) -> Double { (value * 10).rounded(.toNearestOrEven) / 10 }

    /// The first band the shown value is below the top of; High has no top.
    func band(_ value: Double) -> Vo2MaxBand? {
        let shown = Self.shown(value)
        return present.first { $0.below.map { shown < $0 } ?? true }
    }

    /// "women aged 40 to 49", as the legend's heading ends.
    var title: String { "\(sex == "male" ? "men" : "women") aged \(fromAge) to \(toAge)" }

    /// The legend's range, in the values the page shows: "Below 19.7", "19.7 to 25.6", "33.0 and above".
    func range(_ band: Vo2MaxBand) -> String {
        let text = { LiveMetric.vo2Max.text($0) }
        return switch (band.from, band.below) {
        case let (nil, below?): "Below \(text(below))"
        case let (from?, below?): "\(text(from)) to \(text(below - 0.1))"
        case let (from?, nil): "\(text(from)) and above"
        case (nil, nil): ""
        }
    }

    /// "Above Average, 25.7 to 32.9 millilitres per kilogram per minute"; "Low, below 19.7 …".
    func spoken(_ band: Vo2MaxBand) -> String {
        let range = band.from == nil ? "below \(band.below.map(LiveMetric.vo2Max.text) ?? "")" : range(band)
        return "\(band.label), \(range) \(LiveMetric.vo2Max.spokenUnit)"
    }

    /// The cut-points between the bands shown, where the chart draws its thin rules.
    var cuts: [Double] { present.dropFirst().compactMap(\.from) }

    /// The chart's value axis: every band and every value, with room above and below.
    func yDomain(values: [Double]) -> ClosedRange<Double> {
        let (low, high) = (cuts.first ?? values.min() ?? 0, cuts.last ?? values.max() ?? 0)
        let pad = max(3, (high - low) / 4)
        return ((values + [low]).min()! - pad).rounded(.down)...((values + [high]).max()! + pad).rounded(.up)
    }

    /// A band's shading on that axis: the outer two run to its ends.
    func shade(_ band: Vo2MaxBand, in domain: ClosedRange<Double>) -> ClosedRange<Double> {
        (band.from ?? domain.lowerBound)...(band.below ?? domain.upperBound)
    }
}

/// A My health field read leniently: a malformed one reads as nil, so it never blanks the tab.
struct Lenient<Value: Decodable & Sendable>: Decodable, Sendable {
    let value: Value?

    init(from decoder: Decoder) throws { value = try? Value(from: decoder) }
}

extension Lenient: Equatable where Value: Equatable {}
