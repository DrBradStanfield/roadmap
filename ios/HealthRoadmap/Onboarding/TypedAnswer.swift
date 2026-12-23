import Foundation

/// The unit switch is for entry only. It never changes the record's units.
struct TypedAnswer: Equatable {
    /// Arguments are value, metric, from and to. Units are "si" or "conventional".
    typealias Convert = (Double, String, String, String) async -> UnitConversion?

    /// "height" or "weight".
    let metric: String
    /// Centimetres, or the weight, as typed.
    var text = ""
    var feet = ""
    var inches = ""
    var us = false
    /// A box filled from the record and left alone saves nothing, in any unit.
    var edited = false
    /// Count unit taps so an earlier conversion never lands over a later one.
    private(set) var taps = 0
    /// Save what the person typed, never the rounded text shown.
    private var typed: Entry?
    /// The box as the last switch left it.
    private var converted: Entry?

    private struct Entry: Equatable {
        var text, feet, inches: String
        var us: Bool
    }

    private var entry: Entry {
        get { Entry(text: text, feet: feet, inches: inches, us: us) }
        set { (text, feet, inches, us) = (newValue.text, newValue.feet, newValue.inches, newValue.us) }
    }

    private var answer: Entry { entry == converted ? typed ?? entry : entry }

    /// Count the tap before starting its conversion.
    mutating func tapped() -> TypedAnswer {
        taps += 1
        return self
    }

    mutating func land(_ after: TypedAnswer, from before: TypedAnswer) {
        if self == before { self = after }
    }

    static func system(_ us: Bool) -> String { us ? "conventional" : "si" }

    private var isHeight: Bool { metric == "height" }

    var feetInches: MyData.FeetInches? {
        guard !(feet.isEmpty && inches.isEmpty),
              let feet = feet.isEmpty ? 0 : Int(TypedNumber.asciiDigits(feet)),
              let inches = inches.isEmpty ? 0 : Int(TypedNumber.asciiDigits(inches)) else { return nil }
        return MyData.FeetInches(feet: feet, inches: inches)
    }

    /// The box's number in its own units, with US height in inches.
    var value: Double? {
        guard isHeight, us else { return TypedNumber.read(text) }
        return feetInches.map { Double($0.feet * 12 + $0.inches) }
    }

    private func number(_ entry: Entry) -> Double? {
        var box = self
        box.entry = entry
        return box.value
    }

    /// A comma may need clarification. A thousands reading is outside both ranges.
    var question: String? { isHeight && us ? nil : TypedNumber.question(text) }

    mutating func show(_ recorded: Double?, recordUnits: String, convert: Convert) async {
        let shown: UnitConversion? = if let recorded { await convert(recorded, metric, recordUnits, Self.system(us)) } else { nil }
        fill(shown)
    }

    mutating func switchUnits(toUS: Bool, recorded: Double?, recordUnits: String, convert: Convert) async {
        guard toUS != us else { return }
        let mine = answer
        let shown: UnitConversion? = if edited, mine.us != toUS, let value = number(mine) { await convert(value, metric, Self.system(mine.us), Self.system(toUS)) } else { nil }
        us = toUS
        if !edited {
            await show(recorded, recordUnits: recordUnits, convert: convert)
        } else if mine.us == toUS {
            entry = mine
            (typed, converted) = (nil, nil)
        } else if let shown {
            fill(shown)
            (typed, converted) = (mine, entry)
        }
    }

    /// The engine reads the saved value in recordUnits.
    func saved(recordUnits: String, convert: Convert) async -> Double? {
        let mine = answer
        guard edited, let typed = number(mine) else { return nil }
        if Self.system(mine.us) == recordUnits { return typed }
        return await convert(typed, metric, Self.system(mine.us), recordUnits)?.value
    }

    /// For height only. Keep feet and inches as typed.
    func edit(recordUnits: String, convert: Convert) async -> RecordEdit? {
        guard edited else { return nil }
        var mine = self
        mine.entry = answer
        if mine.us { return mine.feetInches.map { .feetInches(feet: $0.feet, inches: $0.inches) } }
        return await saved(recordUnits: recordUnits, convert: convert).map { .profile(height: $0) }
    }

    /// Compare weights in kilograms. The difference must be less than half
    /// the typed step of 0.1 kg or one pound.
    func repeats(_ recorded: Double?, recordUnits: String, convert: Convert) async -> Bool {
        guard let recorded, let typed = await saved(recordUnits: "si", convert: convert),
              let kg = await (recordUnits == "si" ? recorded : convert(recorded, metric, recordUnits, "si")?.value),
              let halfStep = await (answer.us ? convert(0.5, metric, "conventional", "si")?.value : 0.05) else { return false }
        return abs(typed - kg) < halfStep
    }

    private mutating func fill(_ shown: UnitConversion?) {
        if isHeight, us {
            feet = shown?.feetInches.map { String($0.feet) } ?? ""
            inches = shown?.feetInches.map { String($0.inches) } ?? ""
        } else {
            text = shown?.text ?? ""
        }
    }
}
