import XCTest
@testable import HealthRoadmap

/// US-60: "Do you drink alcohol?", asked by the reduce-alcohol card's Dismiss and in
/// About you. The answer goes through the engine's profile write; the engine alone
/// decides which cards the plan holds (ios/engine/my-data.test.ts holds the Node side).
final class AlcoholQuestionTests: XCTestCase {
    private let now = try! Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))

    private func apply(_ engine: HealthEngine, _ edit: RecordEdit, to record: String) throws -> String {
        let outcome = try engine.blocking { [now] in try $0.apply(edit, to: record, now: now, deviceId: "test") }
        XCTAssertTrue(outcome.ok, outcome.message ?? "")
        return try XCTUnwrap(outcome.record)
    }

    /// A man of 56 at 175 cm and 100 kg: BMI 32.7, so the engine suggests reducing alcohol.
    private func heavyRecord(_ engine: HealthEngine) throws -> String {
        var record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        record = try apply(engine, .profile(sex: "male", birthYear: 1970, height: 175), to: record)
        return try apply(engine, .add(metric: "weight", value: 100, day: "2026-10-20"), to: record)
    }

    private func answer(_ engine: HealthEngine, _ record: String) throws -> MyData.Alcohol? {
        try engine.blocking { [now] in try $0.myData(recordJSON: record, now: now, deviceId: "test") }.profile.alcohol?.value
    }

    private func suggestionIds(_ engine: HealthEngine, _ record: String) throws -> [String] {
        let drawn = try engine.blocking { [now] in try $0.screen(recordJSON: record, now: now, deviceId: "test") }
        guard case .planned(_, let sections, _) = drawn.plan else { XCTFail("no plan"); return [] }
        return sections.flatMap { $0.cards.flatMap { $0.suggestions.map(\.id) } }
    }

    func testTheAnswerSavesAndNotAnsweredClearsIt_US60() throws {
        let engine = try HealthEngine()
        let start = try heavyRecord(engine)
        XCTAssertNil(try answer(engine, start))
        let none = try apply(engine, .alcohol(.noDrinking), to: start)
        XCTAssertEqual(try answer(engine, none), .noDrinking)
        let drinks = try apply(engine, .alcohol(.drinks), to: none)
        XCTAssertEqual(try answer(engine, drinks), .drinks)
        let cleared = try apply(engine, .alcohol(nil), to: drinks)
        XCTAssertNil(try answer(engine, cleared))
        // Cleared is stored as null, as every cleared profile field is, so it merges as a write.
        let profile = try XCTUnwrap((JSONSerialization.jsonObject(with: Data(cleared.utf8)) as? [String: Any])?["profile"] as? [String: Any])
        XCTAssertTrue(profile["alcohol"] is NSNull)
        // Another profile edit keeps the answer.
        let kept = try apply(engine, .profile(birthMonth: 6), to: none)
        XCTAssertEqual(try answer(engine, kept), .noDrinking)
    }

    func testTheEngineAloneRemovesTheCardForIDontDrink_US60() throws {
        let engine = try HealthEngine()
        let start = try heavyRecord(engine)
        XCTAssertTrue(try suggestionIds(engine, start).contains(Suggestion.reduceAlcohol))
        XCTAssertTrue(try suggestionIds(engine, try apply(engine, .alcohol(.drinks), to: start)).contains(Suggestion.reduceAlcohol), "I drink keeps it")
        let none = try apply(engine, .alcohol(.noDrinking), to: start)
        XCTAssertFalse(try suggestionIds(engine, none).contains(Suggestion.reduceAlcohol), "I don't drink removes it")
        XCTAssertTrue(try suggestionIds(engine, try apply(engine, .alcohol(nil), to: none)).contains(Suggestion.reduceAlcohol), "Not answered brings it back")
    }

    @MainActor
    func testOnlyTheReduceAlcoholSuggestionCanBeDismissed_US60() throws {
        func suggestion(_ id: String) throws -> Suggestion {
            try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"\#(id)","category":"nutrition","priority":"attention","title":"T","description":"D","alcoholQuestion":{"title":"Q","message":"M","stillDrinks":"S"}}"#.utf8))
        }
        let alcohol = try suggestion("reduce-alcohol")
        let other = try suggestion("trig-nutrition")
        var asked = 0
        let card = PlanCard(category: "nutrition", priority: "attention", suggestions: [other, alcohol])
        let view = PlanCardView(card: card, askAboutAlcohol: AlcoholQuestion(answered: nil) { asked += 1; return { _ in } })
        XCTAssertNil(view.dismiss(for: other))
        _ = try XCTUnwrap(view.dismiss(for: alcohol)).question.ask()
        XCTAssertEqual(asked, 1)
        for id in ["statin-consider", "trig-very-high", "weight-loss", "reduce-alcohol-x"] {
            XCTAssertNil(view.dismiss(for: try suggestion(id)), id)
        }
        XCTAssertNil(PlanCardView(card: card).dismiss(for: alcohol), "no action given, no button")
    }

    /// Only the card holding reduce-alcohol is handed the question; the rest get nil, so
    /// they stay comparable. A drinker's card is handed it too (Brad 2026-11-01).
    @MainActor
    func testOnlyTheReduceAlcoholCardIsHandedTheQuestion_US60() throws {
        func card(_ ids: String...) throws -> PlanCard {
            let suggestions = try ids.map { try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"\#($0)","category":"nutrition","priority":"attention","title":"T","description":"D"}"#.utf8)) }
            return PlanCard(category: "nutrition", priority: "attention", suggestions: suggestions)
        }
        var asked = 0
        let question = AlcoholQuestion(answered: nil) { asked += 1; return { _ in } }
        _ = try XCTUnwrap(try card("trig-nutrition", "reduce-alcohol").asking(question)).ask()
        XCTAssertEqual(asked, 1)
        XCTAssertNil(try card("trig-nutrition", "weight-loss").asking(question))
        let drinker = AlcoholQuestion(answered: .drinks) { asked += 1; return { _ in } }
        _ = try XCTUnwrap(try card("reduce-alcohol").asking(drinker), "a drinker's card gets the question").ask()
        XCTAssertEqual(asked, 2)
        let none = AlcoholQuestion(answered: .noDrinking) { { _ in } }
        XCTAssertNil(try card("reduce-alcohol").asking(none), "a non-drinker: no Dismiss")
    }

    /// The right prompt per answer (US-60 AC3, Brad 2026-11-01): unanswered asks whether
    /// they drink; a drinker is asked whether they still do, "I still drink" saving nothing.
    /// The words are the engine's (AC7, tested below).
    @MainActor
    func testEachAnswerGetsItsOwnPrompt_US60() throws {
        let unanswered = try XCTUnwrap(AlcoholQuestion(answered: nil) { { _ in } })
        XCTAssertEqual(unanswered.choices.map(\.label), ["I don't drink", "I drink"])
        XCTAssertEqual(unanswered.choices.map(\.action), [.save(.noDrinking), .save(.drinks)])
        XCTAssertEqual(unanswered.hint, "Asks whether you drink alcohol")
        let drinker = try XCTUnwrap(AlcoholQuestion(answered: .drinks) { { _ in } })
        XCTAssertEqual(drinker.choices.map(\.label), ["I've stopped", "I still drink"])
        XCTAssertEqual(drinker.choices.map(\.action), [.save(.noDrinking), .explain], "I've stopped saves 'none'; I still drink saves nothing")
        XCTAssertEqual(drinker.hint, "Asks whether you still drink alcohol")
        XCTAssertNil(AlcoholQuestion(answered: .noDrinking) { { _ in } }, "a non-drinker has no card to dismiss")
    }

    /// US-60 AC7: the bundled engine sends the question's words on the reduce-alcohol card, by answer
    /// (health-core alcohol-question-words.ts appAlcoholQuestion; the app keeps no copy). No cloud is
    /// open in the engine here, so the record is on this phone alone and the line claims no other device.
    func testTheEngineSendsTheQuestionsWords_US60_AC7() throws {
        let engine = try HealthEngine()
        func words(_ record: String) throws -> AlcoholWords? {
            let drawn = try engine.blocking { [now] in try $0.screen(recordJSON: record, now: now, deviceId: "test") }
            guard case .planned(_, let sections, _) = drawn.plan else { XCTFail("no plan"); return nil }
            return sections.flatMap { $0.cards.flatMap(\.suggestions) }.first { $0.id == Suggestion.reduceAlcohol }?.alcoholQuestion?.value
        }
        let stays = "This stays on your plan because the advice applies to anyone who drinks. You can change your answer in About you."
        let start = try heavyRecord(engine)
        XCTAssertEqual(try words(start), AlcoholWords(title: "Do you drink alcohol?", message: "Your answer is kept in your record. You can change it in Settings, under About you.", stillDrinks: stays))
        XCTAssertEqual(try words(try apply(engine, .alcohol(.drinks), to: start)), AlcoholWords(title: "Do you still drink alcohol?", message: "Tell us if this has changed.", stillDrinks: stays))
    }

    /// US-60 AC7: the card's Dismiss draws the words the engine sent, whatever they are; an older
    /// engine's card, or words that do not read, show no Dismiss and never hide the card.
    @MainActor
    func testTheCardDrawsTheEnginesWords_US60_AC7() throws {
        func suggestion(_ words: String?) throws -> Suggestion {
            let field = words.map { #","alcoholQuestion":\#($0)"# } ?? ""
            return try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"reduce-alcohol","category":"nutrition","priority":"attention","title":"T","description":"D"\#(field)}"#.utf8))
        }
        let sent = try suggestion(#"{"title":"Engine title","message":"Engine message","stillDrinks":"Engine line"}"#)
        let view = PlanCardView(card: PlanCard(category: "nutrition", priority: "attention", suggestions: [sent]), askAboutAlcohol: AlcoholQuestion(answered: .drinks) { { _ in } })
        XCTAssertEqual(try XCTUnwrap(view.dismiss(for: sent)).words, AlcoholWords(title: "Engine title", message: "Engine message", stillDrinks: "Engine line"))
        for old in [nil, "null", #"{"title":"Q"}"#, "3"] {
            let card = try suggestion(old)
            XCTAssertEqual(card.title, "T", old ?? "no field")
            XCTAssertNil(view.dismiss(for: card), old ?? "an older engine: no Dismiss")
        }
    }

    func testTheAlcoholFieldDecodesLeniently_US60() throws {
        func profile(_ alcohol: String?) throws -> MyData.Profile {
            let field = alcohol.map { #","alcohol":\#($0)"# } ?? ""
            return try JSONDecoder().decode(MyData.Profile.self, from: Data(#"{"sex":"male","heightUnit":"cm"\#(field)}"#.utf8))
        }
        XCTAssertNil(try profile(nil).alcohol?.value, "an older engine sends no field")
        XCTAssertNil(try profile("null").alcohol?.value)
        XCTAssertEqual(try profile(#""none""#).alcohol?.value, .noDrinking)
        XCTAssertEqual(try profile(#""drinks""#).alcohol?.value, .drinks)
        for odd in [#""sometimes""#, "3", "{}", "true"] {
            let read = try profile(odd)
            XCTAssertNil(read.alcohol?.value, odd)
            XCTAssertEqual(read.sex, "male", "an odd answer never hides the rest of the profile")
        }
    }

    func testTheAnswerEncodesAsTheEngineReadsIt_US60() throws {
        func object(_ edit: RecordEdit) throws -> [String: Any] {
            try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(edit)) as? [String: Any])
        }
        XCTAssertEqual(try object(.alcohol(.noDrinking))["alcohol"] as? String, "none")
        XCTAssertEqual(try object(.alcohol(.drinks))["alcohol"] as? String, "drinks")
        let cleared = try object(.alcohol(nil))
        XCTAssertEqual(cleared["kind"] as? String, "alcohol")
        XCTAssertTrue(cleared["alcohol"] is NSNull, "Not answered is sent as null, never left out")
    }
}
