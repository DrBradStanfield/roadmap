import Foundation

enum LabUploadFlow {
    enum Step {
        case choose
        /// The engine owns the upload phase, including consent.
        case shared(UploadSession)
        case failed(String)
        case finished
    }

    enum Event {
        case sharedPicked(UploadSession)
        case failed(String)
        case restart
        case done
    }

    static func transition(_ step: Step, _ event: Event) -> Step {
        switch (step, event) {
        case (.choose, .sharedPicked(let session)): .shared(session)
        case (_, .failed(let message)): .failed(message)
        case (_, .restart): .choose
        case (_, .done): .finished
        default: step
        }
    }
}
