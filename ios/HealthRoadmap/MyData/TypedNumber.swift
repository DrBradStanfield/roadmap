import SwiftUI

/// What a number box accepts as it is typed (Brad 2026-10-22, US-25 AC17b): digits,
/// one decimal mark (either, as the web's `parseLocalisedNumber` reads both) and no
/// more digits than the field can hold. A first guard only: the engine still checks
/// each value's range.
struct TypedNumber {
    /// Most digits before the decimal mark.
    let whole: Int
    /// Most digits after it; 0 allows no decimal mark at all.
    let decimals: Int
    /// The largest value, inclusive, or nil for none past the digit counts.
    var limit: Double? = nil

    /// Blood pressure: whole mmHg, three digits.
    static let pressure = TypedNumber(whole: 3, decimals: 0)
    /// A measurement or blood test: five whole digits (PSA's range ends at 10000) and three decimals.
    static let value = TypedNumber(whole: 5, decimals: 3)
    /// health-core's SUPPLEMENT_DOSE_MAX (US-06 AC25), copied: typing never waits on the
    /// engine. TypedNumberTableTests fails if these widths drift from typed-number.ts (US-25 AC33).
    static let doseMax: Double = 99999
    /// A supplement dose: up to 99999, the web's limit (vitamin D runs to 50,000 IU).
    static let dose = TypedNumber(whole: 5, decimals: 2, limit: doseMax)
    /// health-core's SUPPLEMENT_DOSE_REFUSED (US-06 AC26, AC27), copied: typed-number-cases.test.ts
    /// and TypedNumberTableTests fail if it drifts.
    static let doseRefused = "Enter a dose greater than 0 and no more than 99999, with up to two decimal places. This dose was not saved."

    /// Whether `text` fits this field: health-core's `acceptsTyped` (typed-number.ts);
    /// TypedNumberTableTests replays its cases (US-25 AC39). Arabic-Indic digits and the
    /// Arabic decimal mark count as `read` maps them, so a box takes what it can read. Anything
    /// else is refused, never rewritten: a rewrite could turn a paste of "1,234.5" into a
    /// different number (review R2).
    func accepts(_ text: String) -> Bool {
        let parts = Self.asciiDigits(text).split(separator: /[.,]/, maxSplits: 2, omittingEmptySubsequences: false)
        guard parts.count <= (decimals > 0 ? 2 : 1),
              parts.allSatisfy({ $0.allSatisfy { $0.isASCII && $0.isNumber } })
        else { return false }
        guard parts[0].count <= whole && (parts.count == 1 || parts[1].count <= decimals) else { return false }
        guard let limit, let typed = Double(parts.joined(separator: ".")) else { return true }
        return typed <= limit
    }

    /// The text to put back after a change from `old` to `new`, or nil to keep `new`.
    /// Never an `old` that breaks the rule itself (a loaded 100000 IU dose): putting
    /// that back would flip between two refused texts forever (re-check R5).
    func revert(old: String, new: String) -> String? {
        accepts(new) || !accepts(old) ? nil : old
    }
}

extension View {
    /// While the person edits the box (`editing`), a change that breaks `kind` is
    /// undone. A value the sheet loads is never touched (review R1: a stored
    /// 100000 IU dose must not become 10000).
    func typedNumber(_ text: Binding<String>, _ kind: TypedNumber, editing: Bool) -> some View {
        onChange(of: text.wrappedValue) { old, new in
            if editing, let back = kind.revert(old: old, new: new) { text.wrappedValue = back }
        }
    }
}

extension TypedNumber {
    /// A typed number by the web's rule: health-core's `parseLocalisedNumber`, which the
    /// engine's number door calls. Arabic-Indic digits and decimal mark
    /// become ASCII, JavaScript's `trim` runs, a comma is a decimal mark, and only a plain
    /// decimal reads; anything else is nil. One comma before exactly three digits ("1,234")
    /// is 1234 or 1.234: thousands only when they are inside `range` (the field's input range
    /// in the unit typed, `MyData.inputRange`) and the decimal reading is below it; the decimal
    /// reading is never chosen. Otherwise nil, and the screen asks (`question`). Two or more
    /// comma groups are thousands, read only against a range (US-02 AC7). Pure Swift, so
    /// typing never waits on the engine (US-25 AC21); NumberReadingTests holds it to the
    /// engine's own on the edge cases.
    static func read(_ text: String, range: ClosedRange<Double>? = nil) -> Double? {
        let typed = ascii(text)
        let thousands = Double(typed.replacingOccurrences(of: ",", with: ""))
        if typed.wholeMatch(of: ambiguousComma) != nil {
            guard let range, let thousands, let decimal = Double(typed.replacingOccurrences(of: ",", with: ".")),
                  range.contains(thousands), decimal < range.lowerBound else { return nil }
            return thousands
        }
        if typed.wholeMatch(of: groupedThousands) != nil { return range == nil ? nil : thousands }
        let plain = typed.replacingOccurrences(of: ",", with: ".")
        // ^[+-]?(\d+(\.\d*)?|\.\d+)$, the ASCII digits only.
        var rest = plain.unicodeScalars[...]
        if let sign = rest.first, sign == "+" || sign == "-" { rest.removeFirst() }
        let whole = rest.prefix { ("0"..."9").contains($0) }.count
        rest.removeFirst(whole)
        var decimals = 0
        if rest.first == "." {
            rest.removeFirst()
            decimals = rest.prefix { ("0"..."9").contains($0) }.count
            rest.removeFirst(decimals)
        }
        guard rest.isEmpty, whole + decimals > 0,
              let number = Double(plain), number.isFinite else { return nil }
        // The engine answers in JSON, which writes -0 as 0.
        return number == 0 ? 0 : number
    }

    /// What to ask about a number `read` refused for its commas: "Did you mean 1234 or
    /// 1.234?", or, for grouped thousands with no range, to type it plainly, as the web asks
    /// (health-core `commaQuestion`); nil otherwise, also when `range` reads it.
    static func question(_ text: String, range: ClosedRange<Double>? = nil) -> String? {
        let typed = ascii(text)
        guard read(text, range: range) == nil else { return nil }
        if typed.wholeMatch(of: groupedThousands) != nil { return "Type the number without commas." }
        guard typed.wholeMatch(of: ambiguousComma) != nil else { return nil }
        let parts = typed.split(separator: ",")
        // Each reading is printed as a JavaScript number, which drops a leading + (lead I-6).
        let whole = parts[0].hasPrefix("+") ? parts[0].dropFirst() : parts[0]
        var decimals = String(parts[1])
        while decimals.hasSuffix("0") { decimals.removeLast() }
        let point = decimals.isEmpty ? String(whole) : "\(whole).\(decimals)"
        return "Did you mean \(whole)\(parts[1]) or \(point)?"
    }

    /// health-core's `isTypedSupplementDoseAllowed` (US-06 AC27): nothing typed, or a number above 0
    /// and at most `doseMax` with at most `dose.decimals` digits after the mark. Each case of the
    /// shared table pins it (TypedNumberTableTests), Arabic-Indic texts included (US-25 AC39).
    static func doseAllowed(_ text: String) -> Bool {
        let typed = ascii(text)
        if typed.isEmpty { return true }
        guard let number = read(typed) else { return false }
        let decimals = typed.firstMatch(of: /[.,]([0-9]*)$/)?.1.count ?? 0
        return number > 0 && number <= doseMax && decimals <= dose.decimals
    }

    /// health-core's `mayStillFit` (US-02 AC9): plain ASCII digits, not 0, that more digits could
    /// still bring into `min...max` ("19" on the way to 190), so the range words wait. Each case's
    /// `stillFits` in the shared table pins it (TypedNumberTableTests, US-02 AC19).
    static func mayStillFit(_ text: String, min: Double, max: Double) -> Bool {
        guard !text.isEmpty, text.unicodeScalars.allSatisfy({ ("0"..."9").contains($0) }),
              let n = Double(text), n != 0 else { return false }
        var low = n * 10, span = 10.0
        while low <= max {
            if low + span - 1 >= min { return true }
            low *= 10
            span *= 10
        }
        return false
    }

    /// 1-3 digits (no leading 0), a comma and exactly 3 digits; and two or more such groups.
    private static var ambiguousComma: Regex<Substring> { /[+-]?[1-9][0-9]{0,2},[0-9]{3}/ }
    private static var groupedThousands: Regex<Substring> { /[+-]?[1-9][0-9]{0,2}(?:,[0-9]{3}){2,}/ }

    /// Arabic-Indic digits and the Arabic decimal mark as ASCII, then JavaScript's `trim`.
    /// A comma is kept: `read` decides what it means.
    private static func ascii(_ text: String) -> String {
        var scalars = Array(asciiDigits(text).unicodeScalars)[...]
        while let first = scalars.first, isJavaScriptSpace(first) { scalars.removeFirst() }
        while let last = scalars.last, isJavaScriptSpace(last) { scalars.removeLast() }
        return String(String.UnicodeScalarView(scalars))
    }

    /// health-core's `asciiDigits`: Arabic-Indic and extended digits and the Arabic decimal mark as ASCII.
    static func asciiDigits(_ text: String) -> String {
        String(String.UnicodeScalarView(text.unicodeScalars.map { scalar -> Unicode.Scalar in
            switch scalar.value {
            case 0x0660...0x0669: Unicode.Scalar(scalar.value - 0x0660 + 0x30)!
            case 0x06F0...0x06F9: Unicode.Scalar(scalar.value - 0x06F0 + 0x30)!
            case 0x066B: "."
            default: scalar
            }
        }))
    }

    /// What JavaScript's `trim` removes: its WhiteSpace and LineTerminator.
    private static func isJavaScriptSpace(_ scalar: Unicode.Scalar) -> Bool {
        [0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0xFEFF, 0x2028, 0x2029].contains(scalar.value)
            || scalar.properties.generalCategory == .spaceSeparator
    }
}
