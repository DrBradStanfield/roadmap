import XCTest
@testable import HealthRoadmap

/// The welcome screen's cloud sheet is one state, changed by one pure transition
/// (US-25 AC11j, US-54 AC2). Each row: state, event, phase, then the state and work that follow.
final class WelcomeSheetTests: XCTestCase {
    private typealias Sheet = WelcomeConnect.Sheet
    private typealias Phase = WelcomeConnect.Phase
    private let failed = Phase.failed(SyncProblem(kind: .unreachable))

    func testTheSheetTable_US25_AC11j() {
        let error = Sheet.shown(message: "No connection")
        let rows: [(Sheet, WelcomeConnect.SheetEvent, Phase, Sheet, WelcomeConnect.Effect, String)] = [
            // Taps on the screen.
            (.closed, .flow(.getStarted), .choosing, .closed, .start, "no cloud: the questions"),
            (.closed, .flow(.existing), .choosing, .shown(message: nil), .nothing, "existing user: the sheet"),
            (.closed, .flow(.getStarted), .opening, .shown(message: nil), .open, "a cloud: the sheet, and an open"),
            (.closed, .flow(.existing), failed, .shown(message: nil), .open, "failed: the sheet, and an open"),
            (.closed, .flow(.getStarted), .opened, .closed, .connected, "record open: go on"),
            // On the sheet.
            (.shown(message: nil), .flow(.tryAgain), failed, .shown(message: nil), .open, "Try again opens"),
            (.shown(message: nil), .flow(.tryAgain), .choosing, .shown(message: nil), .nothing, "Try again with no cloud"),
            (.shown(message: nil), .flow(.phaseChanged), .opened, .closed, .connected, "the record opened: go on, once"),
            (.closed, .flow(.phaseChanged), .opened, .closed, .nothing, "sheet closed: nothing"),
            (error, .flow(.phaseChanged), .opened, error, .nothing, "an error's alert holds the screen"),
            (.shown(message: nil), .flow(.phaseChanged), .opening, .shown(message: nil), .nothing, "still opening"),
            // A connect error and its alert.
            (.shown(message: nil), .message("No connection"), .choosing, error, .nothing, "an error shows on the sheet"),
            (error, .message(nil), .opened, .closed, .connected, "dismissing it goes on once the record is open"),
            (error, .message(nil), .opening, .shown(message: nil), .nothing, "dismissing it while opening"),
            (.closed, .message("No connection"), .choosing, .closed, .nothing, "a late error with the sheet closed is dropped"),
            (.shown(message: nil), .message(nil), .opened, .shown(message: nil), .nothing, "clearing no error is no dismissal"),
            // Cancel, or the sheet swiped away, clears any error.
            (error, .close, .opening, .closed, .nothing, "close drops the error"),
            (.shown(message: nil), .close, .opened, .closed, .nothing, "close never goes on"),
            (.closed, .close, .choosing, .closed, .nothing, "close when closed"),
            // A tap that shows the sheet while it shows keeps it as it is.
            (error, .flow(.existing), .opening, error, .open, "the sheet already up keeps its error"),
        ]
        for (sheet, event, phase, expected, effect, why) in rows {
            let next = WelcomeConnect.transition(sheet, event, phase: phase)
            XCTAssertEqual(next.sheet, expected, why)
            XCTAssertEqual(next.effect, effect, why)
        }
    }
}
