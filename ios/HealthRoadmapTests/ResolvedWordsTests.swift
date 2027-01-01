import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-25 AC94: the app's ordinary labels come from the running engine, over the packaged ones.
@MainActor
final class ResolvedWordsTests: XCTestCase {
    private func engine(_ change: String = "") throws -> HealthEngine {
        try HealthEngine(source: BundledEngine().source + "\n" + change, sourceURL: nil, session: StubHTTP.session(), quarantined: true)
    }

    private func answering(_ words: String) -> String {
        "HealthEngine = Object.assign({}, HealthEngine, { phoneWordsJson: () => ({ ok: true, value: JSON.stringify(\(words)) }) });"
    }

    private func labels(_ words: PhoneWords) -> [String: [String: String?]] {
        Dictionary(uniqueKeysWithValues: Mirror(reflecting: words).children.map { group in
            let fields = Mirror(reflecting: group.value).children.first.map { Mirror(reflecting: $0.value).children } ?? .init([])
            return (group.label!, Dictionary(uniqueKeysWithValues: fields.map { ($0.label!, $0.value as? String) }))
        })
    }

    func testEveryPackagedLabelIsThere_US25_AC94() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "phone-words", withExtension: "json"))
        let words = labels(try HealthEngine.readPhoneWordsJson(String(contentsOf: url, encoding: .utf8)))
        XCTAssertFalse(words.isEmpty)
        for (group, fields) in words {
            XCTAssertFalse(fields.isEmpty, group)
            for (label, word) in fields { XCTAssertFalse((word ?? "").isEmpty, "\(group).\(label)") }
        }
    }

    func testTheBundledEngineSaysThePackagedWords_US25_AC94() async throws {
        let words = try await engine().words()
        XCTAssertEqual(words, .packaged)
    }

    func testAnEngineWithoutTheDoorOrWithABrokenOneKeepsThePackagedWords_US25_AC94() async throws {
        for change in ["HealthEngine = Object.assign({}, HealthEngine, { phoneWordsJson: undefined });",
                       "HealthEngine = Object.assign({}, HealthEngine, { phoneWordsJson: () => { throw new Error('broken on purpose'); } });",
                       answering("'words'"), answering("[1]"), answering("{ entry: 'Save' }")] {
            let words = try await engine(change).words()
            XCTAssertEqual(words, .packaged, change)
        }
    }

    func testOnlyAUsableLabelIsTaken_US25_AC94() async throws {
        let words = try await engine(answering("""
        { entry: { save: 'Keep', cancel: '  ', day: 7, now: 'Now {value}', correct: '{day}: correct it', forged: 'New' },
          erase: { title: 'Forged' }, chat: { thinking: '', history: 'Past {chats}' } }
        """)).words()
        XCTAssertEqual([words.entry.save, words.entry.cancel, words.entry.day], ["Keep", "Cancel", "Day"])
        XCTAssertEqual(words.entry.now, "Now {value} {unit}", "a label that lost a place")
        XCTAssertEqual(words.entry.correct.filled(["day": "1 Oct"]), "1 Oct: correct it")
        XCTAssertEqual([words.chat.thinking, words.chat.history], ["Thinking…", "History"])
    }

    func testAPlaceIsFilledOnceAndOnlyByName_US25_AC94() {
        XCTAssertEqual("Now {value} {unit}".filled(["value": "{unit}", "unit": "kg"]), "Now {unit} kg")
        XCTAssertEqual("{other}".filled(["value": "1"]), "{other}")
    }

    func testTheViewsHelpersSayTheEnginesWords_US25_AC94() async throws {
        let words = try await engine(answering("""
        { entry: { save: 'Keep' }, history: { previous: 'was {value}', today: 'This day' }, chat: { thinking: 'Working' }, tour: { spoken: '{count}: {index}' } }
        """)).words()
        XCTAssertEqual(ValueRow.spoken("81", previous: "74", words: words), "81, was 74")
        XCTAssertEqual(DayText.when(.now, now: .now, calendar: .current, words: words), "This day")
        XCTAssertEqual(ChatTranscript.Pending.thinking.line(words), "Working")
        XCTAssertEqual(SnapshotTip.spokenCounter(words), "3: 1")
    }

    /// The names on the app's tab bar.
    static func tabs(_ window: UIWindow) -> [String] {
        func bar(_ view: UIView) -> UITabBar? { view as? UITabBar ?? view.subviews.lazy.compactMap(bar).first }
        return bar(window)?.items?.compactMap(\.title) ?? []
    }
}
