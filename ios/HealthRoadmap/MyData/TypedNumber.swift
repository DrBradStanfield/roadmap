import SwiftUI

/// A first guard only. The engine still checks each value's range.
struct TypedNumber {
    /// Maximum digits before the decimal mark.
    let whole: Int
    /// Maximum digits after the decimal mark. Zero allows no decimal mark.
    let decimals: Int
    /// Inclusive maximum, or nil for digit limits alone.
    var limit: Double? = nil

    /// Blood pressure in whole mmHg.
    static let pressure = TypedNumber(whole: 3, decimals: 0)
    static let value = TypedNumber(whole: 5, decimals: 3)
    static let doseMax: Double = 99999
    static let dose = TypedNumber(whole: 5, decimals: 2, limit: doseMax)

    /// Never rewrite a paste like "1,234.5". It could become a different number.
    func accepts(_ text: String) -> Bool {
        let parts = Self.asciiDigits(text).split(separator: /[.,]/, maxSplits: 2, omittingEmptySubsequences: false)
        guard parts.count <= (decimals > 0 ? 2 : 1),
              parts.allSatisfy({ $0.allSatisfy { $0.isASCII && $0.isNumber } })
        else { return false }
        guard parts[0].count <= whole && (parts.count == 1 || parts[1].count <= decimals) else { return false }
        guard let limit, let typed = Double(parts.joined(separator: ".")) else { return true }
        return typed <= limit
    }

    /// Nil keeps `new`. Never restore an invalid `old` or two refused texts could alternate forever.
    func revert(old: String, new: String) -> String? {
        accepts(new) || !accepts(old) ? nil : old
    }
}

extension View {
    /// Keep `editing` false while loading. A stored 100000 IU dose must never become 10000.
    func typedNumber(_ text: Binding<String>, _ kind: TypedNumber, editing: Bool) -> some View {
        onChange(of: text.wrappedValue) { old, new in
            if editing, let back = kind.revert(old: old, new: new) { text.wrappedValue = back }
        }
    }
}

extension TypedNumber {
    /// `range` is the field's input range in the unit typed.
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
        // JavaScript's JSON.stringify writes -0 as 0.
        return number == 0 ? 0 : number
    }

    static func question(_ text: String, range: ClosedRange<Double>? = nil) -> String? {
        let typed = ascii(text)
        guard read(text, range: range) == nil else { return nil }
        if typed.wholeMatch(of: groupedThousands) != nil { return "Type the number without commas." }
        guard typed.wholeMatch(of: ambiguousComma) != nil else { return nil }
        let parts = typed.split(separator: ",")
        // JavaScript drops a leading + when printing a number.
        let whole = parts[0].hasPrefix("+") ? parts[0].dropFirst() : parts[0]
        var decimals = String(parts[1])
        while decimals.hasSuffix("0") { decimals.removeLast() }
        let point = decimals.isEmpty ? String(whole) : "\(whole).\(decimals)"
        return "Did you mean \(whole)\(parts[1]) or \(point)?"
    }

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

    private static var ambiguousComma: Regex<Substring> { /[+-]?[1-9][0-9]{0,2},[0-9]{3}/ }
    private static var groupedThousands: Regex<Substring> { /[+-]?[1-9][0-9]{0,2}(?:,[0-9]{3}){2,}/ }

    private static func ascii(_ text: String) -> String {
        var scalars = Array(asciiDigits(text).unicodeScalars)[...]
        while let first = scalars.first, isJavaScriptSpace(first) { scalars.removeFirst() }
        while let last = scalars.last, isJavaScriptSpace(last) { scalars.removeLast() }
        return String(String.UnicodeScalarView(scalars))
    }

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

    /// JavaScript's `trim` removes both WhiteSpace and LineTerminator.
    private static func isJavaScriptSpace(_ scalar: Unicode.Scalar) -> Bool {
        [0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0xFEFF, 0x2028, 0x2029].contains(scalar.value)
            || scalar.properties.generalCategory == .spaceSeparator
    }
}
