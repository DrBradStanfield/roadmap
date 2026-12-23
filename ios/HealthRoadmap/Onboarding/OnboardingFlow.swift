import Foundation

@MainActor
enum OnboardingFlow {
    /// `fromSummary` means the answer returns to the summary after Edit.
    struct Page: Equatable {
        var step: OnboardingStep
        var fromSummary = false
    }

    /// Today's weight row and the typed weight in the record's units.
    struct Replace: SheetHeld {
        let id: String
        let value: Double
        var isEmpty: Bool { id.isEmpty }
    }

    typealias Save = SheetSave.State<Replace>

    enum Mode: Equatable {
        case starting
        case connecting
        case page(Page, Save)
        /// Hold the last page while the cover slides down. Nil if no page was shown.
        case finished(Page?)

        var step: OnboardingStep? { page?.step }
        var page: Page? {
            switch self {
            case .starting: nil
            case .connecting: Page(step: .health)
            case .page(let page, _), .finished(let page?): page
            case .finished(nil): nil
            }
        }
        var save: Save? { if case .page(_, let save) = self { save } else { nil } }
        /// The screen's pin is held: taken when the first page shows, given back on finishing.
        var pinned: Bool {
            switch self {
            case .connecting, .page: true
            case .starting, .finished: false
            }
        }
    }

    enum Event {
        /// Nil when there is nothing to ask or the record cannot be read.
        case began(Page?)
        case allowTapped
        case connected(next: OnboardingStep?)
        /// Continue, or a sex choice.
        case tapped
        case landed(Landing, next: OnboardingStep?)
        /// SwiftUI may dismiss the dialog first. Use the row and weight it asked about.
        case confirmed(Replace)
        case declined
        /// Typing or switching units makes the engine's words stale.
        case wordsStale
        /// Back, or a summary line's Edit.
        case moved(Page)
        /// After a restart: the first page for the record now shown; nil when it cannot be read.
        case replanned(Page?)
        /// The summary's Continue.
        case reviewAccepted
    }

    enum Effect: Equatable {
        case pin, repin, unpin, connect, finish
        /// Take the changed record and plan the flow again from it.
        case restart
        case save(OnboardingStep)
        case replace(Replace)
    }

    static func transition(_ mode: Mode, _ event: Event) -> (Mode, [Effect]) {
        switch mode {
        case .starting:
            switch event {
            case .began(let page?): return (.page(page, .editing(message: nil)), [.pin])
            case .began(nil): return (.finished(nil), [.finish])
            case .allowTapped, .connected, .tapped, .landed, .confirmed, .declined, .wordsStale, .moved, .replanned, .reviewAccepted:
                return (mode, [])
            }
        case .connecting:
            switch event {
            case .connected(let next): return advance(from: Page(step: .health), next: next)
            case .began, .allowTapped, .tapped, .landed, .confirmed, .declined, .wordsStale, .moved, .replanned, .reviewAccepted:
                return (mode, [])
            }
        case .page(let page, let save):
            switch event {
            case .began, .connected:
                return (mode, [])
            case .allowTapped:
                return page.step == .health ? (.connecting, [.connect]) : (mode, [])
            case .tapped:
                guard OnboardingStep.questions.contains(page.step) else { return (mode, []) }
                return claim(page, save, .tapped, .save(page.step))
            case .confirmed(let replace):
                return claim(page, save, .confirmed(replace), .replace(replace))
            case .declined:
                return (.page(page, SheetSave.transition(save, .declined)), [])
            case .wordsStale:
                return (.page(page, SheetSave.transition(save, .wordsStale)), [])
            case .landed(let landing, let next):
                guard save == .saving else { return (mode, []) }
                switch landing {
                case .advance: return advance(from: page, next: next)
                case .words(let words): return (.page(page, .editing(message: words)), [.repin])
                // Nothing reached the engine, so the pin stays.
                case .unwritten(let words): return (.page(page, .editing(message: words)), [])
                case .askReplace(let replace): return (.page(page, .asking(replace)), [])
                // Plan again so no tap saves into a record the page never showed
                // and a page with no Back is never refused for good.
                case .restart(let words): return (.page(page, .findingRows(words: words)), [.restart])
                }
            case .replanned(let to):
                guard case .findingRows(let words) = save else { return (mode, []) }
                guard let to else { return (.finished(page), [.unpin, .finish]) }
                return (.page(to, .editing(message: words)), [])
            case .moved(let to):
                return save.busy ? (mode, []) : (.page(to, .editing(message: nil)), [.repin])
            case .reviewAccepted:
                return page.step == .review ? (.finished(page), [.unpin, .finish]) : (mode, [])
            }
        case .finished:
            switch event {
            case .began, .allowTapped, .connected, .tapped, .landed, .confirmed, .declined, .wordsStale, .moved, .replanned, .reviewAccepted:
                return (mode, [])
            }
        }
    }

    private static func advance(from page: Page, next: OnboardingStep?) -> (Mode, [Effect]) {
        if page.fromSummary { return (.page(Page(step: .review), .editing(message: nil)), [.repin]) }
        guard let next else { return (.finished(page), [.unpin, .finish]) }
        return (.page(Page(step: next), .editing(message: nil)), [.repin])
    }

    private static func claim(_ page: Page, _ save: Save, _ event: SheetSave.Event<Replace>, _ effect: Effect) -> (Mode, [Effect]) {
        let next = SheetSave.transition(save, event)
        return (.page(page, next), next == .saving && save != .saving ? [effect] : [])
    }


    /// `stay` means nothing could be written. `typed` is the weight in the record's units.
    enum SaveOutcome: Equatable {
        case stay, unchanged
        case applied(RecordStore.ApplyResult, typed: Double? = nil)
        case replaced(RecordStore.ApplyResult)
    }

    enum Landing: Equatable { case advance, words(String), unwritten(String), askReplace(Replace), restart(String) }

    static let couldNotSave = "That could not be saved."

    /// `moved` means the pinned record is no longer the one shown.
    static func landing(_ outcome: SaveOutcome, step: OnboardingStep, moved: Bool = false) -> Landing {
        switch outcome {
        case .stay:
            return .unwritten(couldNotSave)
        case .unchanged:
            return .advance
        // Ask before replacing today's weight with the one typed.
        // Apple Health's imported weight never names a row.
        case .applied(.refused(_, let id?), let typed?) where step == .weight:
            return .askReplace(Replace(id: id, value: typed))
        case .applied(.refused(let words, _), _) where moved, .replaced(.refused(let words, _)) where moved:
            return .restart(words)
        case .applied(let result, _), .replaced(let result):
            switch result {
            case .saved: return .advance
            case .refused(let words, _): return .words(words)
            }
        }
    }
}
