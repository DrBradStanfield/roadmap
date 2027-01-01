import XCTest
@testable import HealthRoadmap

final class ChatStreamTests: XCTestCase {
    private func streamed(_ events: [ChatStreamEvent]) -> ChatTranscript {
        var transcript = ChatTranscript()
        let index = transcript.ask("Is my LDL OK?")
        for event in events { transcript.stream(event, into: index) }
        return transcript
    }

    func testARestartingStatusClearsThePreambleBeforeDone_US52_AC6f() {
        let transcript = streamed([
            .status("Writing the answer"),
            .text("Let me run those numbers. "),
            .status("Running your numbers through the roadmap"),
            .text("Your LDL is "),
            .text("above target."),
        ])
        XCTAssertEqual(transcript.shown.map(\.text), ["Is my LDL OK?", "Your LDL is above target."])
    }

    func testATurnWithNoRestartKeepsEveryStreamedWord_US52_AC6f() {
        let transcript = streamed([.status("Reading your question"), .status("Writing the answer"), .text("ApoB counts "), .text("particles.")])
        XCTAssertEqual(transcript.shown.map(\.text), ["Is my LDL OK?", "ApoB counts particles."])
    }

    func testTheArticlesReadSurviveARestart_US52_AC6f() {
        let transcript = streamed([.sources(["ApoB explained"]), .text("Preamble"), .status("Running your numbers through the roadmap"), .text("Answer")])
        XCTAssertEqual(transcript.lines.last?.sources, ["ApoB explained"])
        XCTAssertEqual(transcript.lines.last?.text, "Answer")
    }

    func testThePendingLineFollowsTheStream_US52_AC6g() {
        var transcript = ChatTranscript()
        let index = transcript.ask("Is my LDL OK?")
        XCTAssertEqual(transcript.pending?.line(.packaged), "Thinking…", "from Send, before any event")
        let steps: [(ChatStreamEvent, String?)] = [
            (.thinking, "Thinking…"),
            (.status("Writing the answer"), "Writing the answer…"),
            (.thinking, "Writing the answer…"),
            (.thinking, "Writing the answer…"),
            (.text("Your LDL is above target."), "Answering…"),
            (.thinking, "Answering…"),
            (.done(content: "Your LDL is above target.", isFallback: false, error: nil), nil),
        ]
        for (event, words) in steps {
            transcript.stream(event, into: index)
            XCTAssertEqual(transcript.pending?.line(.packaged), words, "after \(event)")
        }
        XCTAssertEqual(transcript.shown.map(\.text), ["Is my LDL OK?", "Your LDL is above target."], "no draft notes in the answer")
    }

    func testARestartShowsTheStatusAndAnEndedTurnClearsTheLine_US52_AC6g() {
        var transcript = streamed([.thinking, .text("Let me run those numbers. "), .status("Running your numbers through the roadmap")])
        XCTAssertEqual(transcript.pending?.line(.packaged), "Running your numbers through the roadmap…")
        transcript.stream(.text("Your LDL"), into: transcript.lines.count - 1)
        XCTAssertEqual(transcript.pending?.line(.packaged), "Answering…")
        _ = transcript.stop(.streaming(turn: 1))
        XCTAssertNil(transcript.pending)

        var failed = streamed([.thinking])
        failed.fail(URLError(.timedOut), in: .streaming(turn: 1))
        XCTAssertNil(failed.pending)
    }
}
