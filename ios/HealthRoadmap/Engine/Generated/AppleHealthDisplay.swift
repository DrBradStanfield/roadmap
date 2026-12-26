// Generated from health-core by npx tsx ios/scripts/gen-contract.ts
// contractHash: 4b2c6adc07bbadc9

struct AppleHealthDisplay {
    let topic: HealthTopic
    let title: String
    let unit: String
    let spokenUnit: String
    let decimals: Int
    let grouped: Bool

    static let order: [LiveMetric] = [.sleep, .vo2Max, .restingHeartRate, .steps]
    static let hour = "hr"
    static let minute = "min"
    static let inBed = "in bed"
    static let currentBandOpacity = 0.45
    static let otherBandOpacity = 0.32
    static let trendDays = 30
    static let trendMinimum = 2
    static let trendFallback = 7
}

extension LiveMetric {
    var display: AppleHealthDisplay {
        switch self {
        case .sleep:
            AppleHealthDisplay(topic: .sleep, title: "Sleep", unit: "",
                               spokenUnit: "", decimals: 0, grouped: false)
        case .vo2Max:
            AppleHealthDisplay(topic: .fitness, title: "VO2 max", unit: "mL/kg/min",
                               spokenUnit: "millilitres per kilogram per minute", decimals: 1, grouped: false)
        case .restingHeartRate:
            AppleHealthDisplay(topic: .fitness, title: "Resting Heart Rate", unit: "bpm",
                               spokenUnit: "beats per minute", decimals: 0, grouped: false)
        case .steps:
            AppleHealthDisplay(topic: .fitness, title: "Steps", unit: "steps",
                               spokenUnit: "steps", decimals: 0, grouped: true)
        }
    }
}
