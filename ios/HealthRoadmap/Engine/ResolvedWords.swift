import Foundation
import SwiftUI

/// The app's ordinary labels (US-25 AC94): the packaged ones, each replaced by the running engine's when that is usable.
/// Set where the engine is chosen and never changed under its screens.
/// Consent, erase, sync safety, permission and clinical words are not here: an engine cannot change them.
@dynamicMemberLookup
struct ResolvedWords: Equatable, Sendable {
    private let labels: PhoneWords

    private typealias Table = [String: [String: String]]

    private static let table: Table = {
        guard let url = Bundle.main.url(forResource: "phone-words", withExtension: "json"), let data = try? Data(contentsOf: url),
              let table = try? JSONDecoder().decode(Table.self, from: data)
        else { preconditionFailure("phone-words.json is missing: run ios/scripts/build-engine.mjs") }
        return table
    }()

    static let packaged = ResolvedWords(answer: nil)

    /// `resolvePhoneWords` in phone-words.ts is the same rule. It runs here because the engine's answer is what it checks.
    init(answer: String?) {
        let given = answer.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } as? [String: Any] ?? [:]
        let words = Self.table.map { group, packaged in
            let given = given[group] as? [String: Any] ?? [:]
            return (group, Dictionary(uniqueKeysWithValues: packaged.map { key, original in
                guard let word = given[key] as? String, word.contains(where: { !$0.isWhitespace }), Self.marks(word) == Self.marks(original)
                else { return (key, original) }
                return (key, word)
            }))
        }
        do {
            labels = try JSONDecoder().decode(PhoneWords.self, from: JSONEncoder().encode(Dictionary(uniqueKeysWithValues: words)))
        } catch {
            preconditionFailure("phone-words.json does not fit PhoneWords")
        }
    }

    private static func marks(_ text: String) -> [String] {
        text.matches(of: /\{[a-zA-Z]+\}|[{}]/).map { String($0.output) }.sorted()
    }

    @dynamicMemberLookup
    struct Group<Words> {
        fileprivate let words: Words?

        /// Every label is in the packaged file, which ResolvedWordsTests holds.
        subscript(dynamicMember label: KeyPath<Words, String?>) -> String { words?[keyPath: label] ?? "" }
    }

    subscript<Words>(dynamicMember group: KeyPath<PhoneWords, Words?>) -> Group<Words> { Group(words: labels[keyPath: group]) }
}

extension String {
    /// A label's `{name}` places filled. A value that holds braces itself is left as it is.
    func filled(_ values: [String: String]) -> String {
        replacing(/\{([a-zA-Z]+)\}/) { values[String($0.output.1)] ?? String($0.output.0) }
    }
}

extension EnvironmentValues {
    @Entry var phoneWords = ResolvedWords.packaged
}

extension HealthEngine {
    /// An engine without the door, or whose door fails, runs with the packaged words.
    func words() -> ResolvedWords { ResolvedWords(answer: (try? doorPhoneWordsJson()) ?? nil) }
}
