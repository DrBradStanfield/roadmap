import XCTest
@testable import HealthRoadmap

/// My health's order has two producers, the engine's layout and the app's own, and one view that draws either (US-73 AC32).
/// The engine's is drawn when it holds everything the record does; else the whole page is the app's own (US-73 AC33).
@MainActor
final class DrawnTopicTests: XCTestCase {
    private nonisolated static let now = "2026-10-21T12:30:00.000Z"

    /// One answer of the engine, whose layout a test may rewrite.
    private struct Answer {
        let data: MyData, plan: PlanState?, topics: TopicLayout?, questions: QuestionCards?, whtr: MetricHistory?
        let layout: [String: Any]

        func read(_ layout: [String: Any]) throws -> HealthLayout {
            try JSONDecoder().decode(HealthLayout.self, from: JSONSerialization.data(withJSONObject: layout))
        }

        /// The page as the app draws it, from this layout or, with none, in the app's own order.
        func page(_ layout: [String: Any]?) throws -> [DrawnTopic] {
            HealthPage(data: data, plan: plan, layout: topics, whtr: whtr, questions: questions, engine: try layout.map(read)).order
        }

        /// The engine's order alone, whether or not it would be drawn.
        func engines(_ layout: [String: Any]) throws -> [DrawnTopic] { try read(layout).drawn(data, plan, questions) }
    }

    private func answer(_ json: String, now: String = DrawnTopicTests.now) throws -> Answer {
        let engine = try HealthEngine()
        let day = try Date(now, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        let raw = try engine.blocking { try $0.call("screenJson", [json, now, "test", "{}", $0.undefinedArgument, $0.undefinedArgument, true, true]) }
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        let answer = try JSONDecoder().decode(ScreenAnswer.self, from: Data(raw.utf8))
        let whtr = try? engine.blocking { try $0.history(recordJSON: json, metric: HealthPage.whtrSummary, now: day, deviceId: "test", series: "whtr") }
        return Answer(data: answer.myData, plan: answer.plan.state, topics: answer.plan.topics, questions: answer.plan.questions, whtr: whtr,
                      layout: try XCTUnwrap(sent["layout"] as? [String: Any], "the engine sent a layout"))
    }

    private struct Table: Decodable {
        struct Case: Decodable { let name: String, record: OpaqueJSON, items: [String] }
        let now: String, cases: [Case]
    }

    /// health-core's list of what each record holds (ios/engine/layout-items.test.ts).
    private func table() throws -> Table {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "layout-items-cases", withExtension: "json"), "run ios/scripts/build-engine.mjs")
        return try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
    }

    /// A record with a value of every metric, lab tests, guides, medicines and a stopped supplement.
    private func everything() throws -> Answer {
        let table = try table()
        let row = try XCTUnwrap(table.cases.first { $0.name == "everything" })
        return try answer(text(row.record), now: table.now)
    }

    private func text(_ record: OpaqueJSON) throws -> String { String(decoding: try JSONEncoder().encode(record), as: UTF8.self) }

    private static func topics(_ layout: [String: Any]) -> [[String: Any]] { layout["topics"] as? [[String: Any]] ?? [] }
    private static func groups(_ topic: [String: Any]) -> [[String: Any]] { topic["groups"] as? [[String: Any]] ?? [] }
    private static func lines(_ group: [String: Any]) -> [[String: Any]] { group["lines"] as? [[String: Any]] ?? [] }

    /// The layout with one group's lines rewritten.
    private static func with(_ layout: [String: Any], _ topic: Int, _ group: Int, _ change: ([[String: Any]]) -> [[String: Any]]) -> [String: Any] {
        var (layout, all) = (layout, topics(layout))
        var inside = groups(all[topic])
        inside[group]["lines"] = change(lines(inside[group]))
        all[topic]["groups"] = inside
        layout["topics"] = all
        return layout
    }

    private func sample() throws -> [String: Any] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    }

    private func record(_ change: (inout [String: Any]) -> Void) throws -> String {
        var record = try sample()
        change(&record)
        return String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
    }

    private static func add(_ rows: [[String: Any]], to key: String, in record: inout [String: Any]) {
        record[key] = (record[key] as? [[String: Any]] ?? []) + rows
    }

    private static func measurement(_ id: String, _ metric: String, _ value: Double, _ day: String) -> [String: Any] {
        ["id": id, "metricType": metric, "value": value, "recordedAt": day, "createdAt": "\(day)T08:00:00Z",
         "source": "manual", "status": "active", "correctsId": NSNull(), "externalId": NSNull()]
    }

    private func records() throws -> [(name: String, json: String)] {
        let golden = try XCTUnwrap(Bundle(for: Self.self).urls(forResourcesWithExtension: "json", subdirectory: nil))
            .filter { $0.lastPathComponent.hasSuffix(".record.json") }
            .map { ($0.lastPathComponent.replacingOccurrences(of: ".record.json", with: ""), try String(contentsOf: $0, encoding: .utf8)) }
            .sorted { $0.0 < $1.0 }
        XCTAssertGreaterThanOrEqual(golden.count, 5, "run ios/scripts/build-engine.mjs")
        let engine = try HealthEngine()
        let now = try Date(Self.now, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        let empty = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test") }
        let waist = [Self.measurement("w1", "waist", 88, "2026-03-01"), Self.measurement("w2", "waist", 84, "2026-06-01")]
        let kidneys = [ReviewFixesTests.lab("c1", "creatinine", 80, "µmol/L", "2026-03-01", core: true),
                       ReviewFixesTests.lab("c2", "creatinine", 85, "µmol/L", "2026-06-01", core: true),
                       ReviewFixesTests.lab("f1", "ferritin", 90, "µg/L", "2026-06-01")]
        return golden + [
            ("empty", empty),
            ("full", try record {
                Self.add(waist, to: "measurements", in: &$0)
                Self.add(kidneys, to: "labValues", in: &$0)
            }),
            ("high blood pressure", try record { Self.add([Self.measurement("u1", "systolic_bp", 185, "2026-10-20"), Self.measurement("u2", "diastolic_bp", 125, "2026-10-20")], to: "measurements", in: &$0) }),
            ("no apoB or LDL", try record { $0["labValues"] = ($0["labValues"] as? [[String: Any]] ?? []).filter { !["apob", "ldl"].contains($0["metricName"] as? String) } }),
            ("supplements", try record {
                let rows = [("omega3", "Omega-3", "active"), ("my-tea", "My tea", "active"), ("creatine", "Creatine", "stopped"), ("zinc", "Zinc", "stopped")]
                Self.add(rows.enumerated().map { index, row in
                    ["id": "\(row.0)-1", "supplementKey": row.0, "supplementName": row.1, "doseValue": 1, "doseUnit": "g", "status": row.2, "startedAt": "2026-08-01",
                     "changeType": row.2 == "active" ? "started" : "stopped", "updatedAt": "2026-08-0\(index + 1)T08:00:00Z", "lamport": index + 1]
                }, to: "supplements", in: &$0)
            }),
            ("older man", try record { var person = $0["profile"] as? [String: Any] ?? [:]; person["sex"] = "male"; person["birthYear"] = 1962; $0["profile"] = person }),
        ]
    }

    /// Each part as a short line of ids, so a difference reads as one.
    private func lines(_ topic: DrawnTopic?) -> [String] {
        topic?.parts.map { part in
            switch part {
            case .values(let values, let adds): "values " + (values.map(\.id) + (adds ? ["add"] : [])).joined(separator: ",")
            case .cards(let cards, let heading, let inside):
                "cards " + (heading.map { "[\($0)] " } ?? "") + cards.map { $0.suggestions.map { $0.id + (inside[$0.id].map { "?" + $0.id } ?? "") }.joined(separator: "+") }.joined(separator: ",")
            case .questions(let cards): "questions " + cards.map(\.id).joined(separator: ",")
            case .medicines(let rows): "medicines " + rows.map(\.key).joined(separator: ",")
            case .screenings(let sections, let advice): "screenings " + sections.flatMap(\.groups).map { $0.id + (advice[$0.id].map { ">" + $0.id } ?? "") }.joined(separator: ",")
            case .supplements(let drawn):
                "supplements " + [drawn.list?.rows.map(\.key), drawn.list?.group?.rows.map(\.key), drawn.others.map(\.key), drawn.stopped.map(\.key)]
                    .map { ($0 ?? ["none"]).joined(separator: ",") }.joined(separator: " | ")
            case .live, .providerMedicines, .screeningNote: part.kind
            }
        } ?? ["not drawn"]
    }

    private func differences(_ today: [DrawnTopic], _ engine: [DrawnTopic]) -> [String] {
        let order = today.map(\.topic) == engine.map(\.topic) ? [] : ["order: \(today.map(\.topic.rawValue)) / \(engine.map(\.topic.rawValue))"]
        return order + HealthTopic.allCases.compactMap { topic in
            let (a, b) = (today.first { $0.topic == topic }, engine.first { $0.topic == topic })
            guard a != b else { return nil }
            let (left, right) = (lines(a), lines(b))
            guard left != right else { return "\(topic.rawValue): the same lines, other words" }
            return "\(topic.rawValue): \(left.filter { !right.contains($0) }) / \(right.filter { !left.contains($0) })"
        }
    }

    func testTheEnginesOrderDrawsWhatTheAppsOwnDoes_US73_AC32() throws {
        for (name, json) in try records() {
            let answer = try answer(json)
            let engine = try answer.engines(answer.layout)
            XCTAssertEqual(differences(try answer.page(nil), engine), [], name)
            if name == "supplements" {
                let drawn = try XCTUnwrap(engine.lazy.flatMap(\.parts).compactMap { if case .supplements(let drawn) = $0 { drawn } else { nil } }.first)
                XCTAssertFalse(drawn.others.isEmpty, "one the list does not hold")
                XCTAssertEqual(drawn.stopped.count, 2)
            }
        }
    }

    func testTheAppListsWhatHealthCoreDoes_US73_AC33() throws {
        let table = try table()
        XCTAssertGreaterThan(table.cases.count, 8)
        for row in table.cases {
            let answer = try answer(text(row.record), now: table.now)
            XCTAssertEqual(HealthPage.held(answer.data, answer.plan, answer.topics, answer.questions).sorted(), row.items.sorted(), row.name)
            let layout = try answer.read(answer.layout)
            XCTAssertNotNil(HealthPage.engineOrder(layout, answer.data, answer.plan, answer.topics, answer.questions), "\(row.name): the engine's order is drawn")
        }
    }

    /// Any one thing missing, sent twice or unknown, and the whole page is the app's own.
    func testALayoutThatIsNotWholeIsNotDrawn_US73_AC33() throws {
        let answer = try everything()
        let own = try answer.page(nil)
        var (kinds, checked) = (Set<String>(), 0)
        func refused(_ layout: [String: Any], _ why: String) throws {
            XCTAssertNil(HealthPage.engineOrder(try answer.read(layout), answer.data, answer.plan, answer.topics, answer.questions), why)
            XCTAssertEqual(try answer.page(layout), own, why)
            checked += 1
        }
        for (t, topic) in Self.topics(answer.layout).enumerated() {
            for (g, group) in Self.groups(topic).enumerated() {
                for (l, line) in Self.lines(group).enumerated() {
                    let name = "\(topic["id"] ?? "") \(line["kind"] ?? "") \(line["id"] ?? "")"
                    kinds.insert(line["kind"] as? String ?? "")
                    let without = Self.with(answer.layout, t, g) { lines in lines.enumerated().filter { $0.offset != l }.map(\.element) }
                    let twice = Self.with(answer.layout, t, g) { $0 + [line] }
                    // The supplement list always ends with its one Add row, and a group's blood-test Add row is one.
                    if line["id"] as? String == "addSupplement" { XCTAssertEqual(try answer.page(without), own) } else { try refused(without, "\(name) left out") }
                    if line["kind"] as? String == "action" { XCTAssertEqual(try answer.page(twice), own) } else { try refused(twice, "\(name) twice") }
                }
            }
            var fewer = answer.layout
            fewer["topics"] = Self.topics(answer.layout).enumerated().filter { $0.offset != t }.map(\.element)
            try refused(fewer, "\(topic["id"] ?? "") left out")
        }
        try refused(Self.with(answer.layout, 0, 0) { $0 + [["kind": "row", "id": "not-in-the-record"]] }, "an unknown row")
        for (id, topic) in [("whtr", "weight"), ("egfr", "bloodTests"), ("nonHdl", "cholesterol")] {
            let (t, g) = try place(topic, in: answer.layout) { $0["id"] as? String == id }
            try refused(Self.with(answer.layout, t, g) { lines in
                lines.map { line in line["id"] as? String == id ? line.merging(["opens": "ldl"]) { _, new in new } : line }
            }, "\(id) opens another page")
        }
        XCTAssertEqual(kinds, ["row", "derived", "suggestion", "screening", "question", "medicine", "supplement", "stopped", "action", "slot"], "every kind was tried")
        XCTAssertGreaterThan(checked, 100)
    }

    /// The first group of a topic that holds such a line.
    private func place(_ id: String, in layout: [String: Any], _ holds: ([String: Any]) -> Bool) throws -> (topic: Int, group: Int) {
        let t = try XCTUnwrap(Self.topics(layout).firstIndex { $0["id"] as? String == id })
        return (t, try XCTUnwrap(Self.groups(Self.topics(layout)[t]).firstIndex { Self.lines($0).contains(where: holds) }, id))
    }

    /// A layout that holds everything once, but that the view would draw otherwise than it was sent.
    func testALayoutDrawnOtherwiseThanSentIsRefused_US73_AC33() throws {
        let answer = try everything()
        let own = try answer.page(nil)
        func regrouped(_ topic: Int, _ change: ([[String: Any]]) -> [[String: Any]]) -> [String: Any] {
            var (layout, all) = (answer.layout, Self.topics(answer.layout))
            all[topic]["groups"] = change(Self.groups(all[topic]))
            layout["topics"] = all
            return layout
        }
        func refused(_ layout: [String: Any], _ why: String) throws {
            XCTAssertNil(HealthPage.engineOrder(try answer.read(layout), answer.data, answer.plan, answer.topics, answer.questions), why)
            XCTAssertEqual(try answer.page(layout), own, why)
        }
        let screening = try place("screening", in: answer.layout) { $0["kind"] as? String == "screening" }
        try refused(regrouped(screening.topic) { groups in
            var (groups, half) = (groups, groups[screening.group])
            let lines = Self.lines(half)
            XCTAssertGreaterThan(lines.count, 1)
            half["lines"] = Array(lines.prefix(1))
            groups[screening.group]["lines"] = Array(lines.dropFirst())
            return groups.prefix(screening.group) + [half] + groups.dropFirst(screening.group)
        }, "a section in two halves")

        // The guide at the end of a topic, moved between its two cards: whole and once, but out of its kind's place.
        let guide = try place("weight", in: answer.layout) { $0["kind"] as? String == "question" }
        let card = try place("weight", in: answer.layout) { $0["kind"] as? String == "suggestion" }
        let question = try XCTUnwrap(Self.lines(Self.groups(Self.topics(answer.layout)[guide.topic])[guide.group]).first)
        func mixed(_ between: Bool) -> [String: Any] {
            regrouped(guide.topic) { groups in
                let isCard = { (group: [String: Any]) in Self.lines(group).contains { $0["kind"] as? String == "suggestion" } }
                let cards = groups.filter(isCard).flatMap(Self.lines)
                let lines = between ? cards.prefix(1) + [question] + cards.dropFirst() : cards + [question]
                let rest = groups.enumerated().filter { !isCard($0.element) && $0.offset != guide.group }
                return rest.filter { $0.offset < card.group }.map(\.element) + [["lines": Array(lines)]] + rest.filter { $0.offset > card.group }.map(\.element)
            }
        }
        XCTAssertNotNil(HealthPage.engineOrder(try answer.read(mixed(false)), answer.data, answer.plan, answer.topics, answer.questions), "cards, then the guide")
        try refused(mixed(true), "a guide between two cards of one group")

        let list = try place("supplements", in: answer.layout) { $0["kind"] as? String == "supplement" }
        try refused(regrouped(list.topic) { $0.reversed() }, "the supplements taken before the list")
    }

    /// Topics, groups and rows follow the engine. A card moved out of US-73 AC4's order does not.
    func testTheEnginesOrderIsDrawn_US73_AC33() throws {
        let answer = try everything()
        let own = try answer.page(nil)
        var reversed = answer.layout
        reversed["topics"] = Array(Self.topics(answer.layout).reversed())
        XCTAssertEqual(try answer.page(reversed).map(\.topic), own.map(\.topic).reversed())

        let (t, cholesterol) = try XCTUnwrap(Self.topics(answer.layout).enumerated().first { $0.element["id"] as? String == "cholesterol" }.map { ($0.offset, $0.element) })
        var topics = Self.topics(answer.layout)
        topics[t]["groups"] = Array(Self.groups(cholesterol).reversed())
        reversed["topics"] = topics
        let drawn = { (page: [DrawnTopic]) in page.first { $0.topic == .cholesterol }?.parts ?? [] }
        XCTAssertEqual(drawn(try answer.page(reversed)).map(\.kind), drawn(own).map(\.kind).reversed())

        let rows = try answer.page(Self.with(answer.layout, t, 0) { $0.reversed() })
        let ids = { (parts: [DrawnTopic.Part]) in parts.flatMap { part in if case .values(let values, _) = part { values.map(\.id) } else { [String]() } } }
        XCTAssertEqual(ids(drawn(rows)), ids(drawn(own)).reversed())

        let (f, g) = try XCTUnwrap(Self.topics(answer.layout).enumerated().lazy.compactMap { at, topic in
            Self.groups(topic).firstIndex { Self.lines($0).filter { $0["kind"] as? String == "suggestion" }.count > 1 }.map { (at, $0) }
        }.first)
        XCTAssertEqual(try answer.page(Self.with(answer.layout, f, g) { $0.reversed() }), own, "cards in another order")
    }

    /// No badge, foot, notice, target or other sentence in the engine's layout is ever drawn.
    func testTheLayoutsOwnWordsAreNeverDrawn_US73_AC32() throws {
        for (name, json) in try records() {
            let answer = try answer(json)
            var (flags, sent) = (0, answer.layout)
            sent["notice"] = ["title": "FLAG", "text": "FLAG"]
            sent["topics"] = Self.topics(sent).map { topic in
                var topic = topic
                topic["groups"] = Self.groups(topic).map { group in
                    var group = group
                    for key in ["badge", "foot", "heading", "category"] { group[key] = "FLAG" }
                    group["lines"] = Self.lines(group).map { line in
                        var line = line
                        for key in ["target", "label", "title", "summary", "due", "line", "add", "heading", "day", "addDose", "action"] { line[key] = "FLAG" }
                        flags += 1
                        return line
                    }
                    return group
                }
                return topic
            }
            XCTAssertGreaterThan(flags, 0, name)
            XCTAssertEqual(try answer.page(sent), try answer.page(answer.layout), name)
            XCTAssertEqual(try answer.engines(sent), try answer.engines(answer.layout), name)
        }
    }
}
