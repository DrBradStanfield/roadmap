import Foundation

/// A question card (`QuestionCard`, generated from the engine door `questionCardsJson`): a button on a My health section,
/// worded as a question, that opens static education text, the same for every reader. The text, who is offered which
/// card and where each sits live once in health-core (library/question-cards.ts, US-79 AC6, AC7, US-77 AC32); the app
/// keeps no copy and no rule.
extension QuestionCard: Identifiable {}

extension QuestionCards {
    /// The door's answer, read; nil when there is none (an engine before the door) or it does not read, and then no
    /// question row shows. My health draws the rest as before.
    static func read(_ text: String?) -> QuestionCards? {
        text.flatMap { try? HealthEngine.readQuestionCardsJson($0) }
    }
}
