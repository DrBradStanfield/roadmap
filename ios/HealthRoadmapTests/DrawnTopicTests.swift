import XCTest
@testable import HealthRoadmap

/// My health's order has two producers, today's in the app and the engine's layout, and one view that draws either (US-73 AC32).
/// Only today's is drawn. These tests name each place where the engine's would draw something else.
@MainActor
final class DrawnTopicTests: XCTestCase {
    private nonisolated static let now = "2026-10-21T12:30:00.000Z"

    /// Both producers on one answer of the engine, whose layout `change` may rewrite first.
    private func both(_ json: String, change: (inout [String: Any]) -> Void = { _ in }) throws -> (today: [DrawnTopic], engine: [DrawnTopic]) {
        let engine = try HealthEngine()
        let now = try Date(Self.now, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        let raw = try engine.blocking { try $0.call("screenJson", [json, Self.now, "test", "{}", $0.undefinedArgument, $0.undefinedArgument, true]) }
        var sent = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        var layout = try XCTUnwrap(sent["layout"] as? [String: Any], "the engine sent a layout")
        change(&layout)
        sent["layout"] = layout
        let answer = try JSONDecoder().decode(ScreenAnswer.self, from: JSONSerialization.data(withJSONObject: sent))
        let whtr = try? engine.blocking { [now] in try $0.history(recordJSON: json, metric: HealthPage.whtrSummary, now: now, deviceId: "test", series: "whtr") }
        let (plan, questions) = (answer.plan.state, answer.plan.questions)
        let page = HealthPage(data: answer.myData, plan: plan, layout: answer.plan.topics, whtr: whtr, questions: questions)
        return (page.order, try XCTUnwrap(answer.layout?.value, "the layout reads").drawn(answer.myData, plan, questions))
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

    func testTheEnginesOrderDrawsWhatTodaysDoes_US73_AC32() throws {
        for (name, json) in try records() {
            let (today, engine) = try both(json)
            XCTAssertEqual(differences(today, engine), [], name)
            if name == "supplements" {
                let drawn = try XCTUnwrap(engine.lazy.flatMap(\.parts).compactMap { if case .supplements(let drawn) = $0 { drawn } else { nil } }.first)
                XCTAssertFalse(drawn.others.isEmpty, "one the list does not hold")
                XCTAssertEqual(drawn.stopped.count, 2)
            }
        }
    }

    /// No badge, foot, notice, target or other sentence in the engine's layout is ever drawn.
    func testTheLayoutsOwnWordsAreNeverDrawn_US73_AC32() throws {
        for (name, json) in try records() {
            let engine = try both(json).engine
            var flags = 0
            let flagged = try both(json) { sent in
                sent["notice"] = ["title": "FLAG", "text": "FLAG"]
                sent["topics"] = (sent["topics"] as? [[String: Any]] ?? []).map { topic in
                    var topic = topic
                    topic["groups"] = (topic["groups"] as? [[String: Any]] ?? []).map { group in
                        var group = group
                        for key in ["badge", "foot", "heading", "category"] { group[key] = "FLAG" }
                        group["lines"] = (group["lines"] as? [[String: Any]] ?? []).map { line in
                            var line = line
                            for key in ["target", "label", "title", "summary", "due", "line", "add", "heading", "day", "addDose", "action"] { line[key] = "FLAG" }
                            flags += 1
                            return line
                        }
                        return group
                    }
                    return topic
                }
            }.engine
            XCTAssertGreaterThan(flags, 0, name)
            XCTAssertEqual(flagged, engine, name)
        }
    }
}
